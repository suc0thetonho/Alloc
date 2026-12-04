import { randomBytes } from 'node:crypto';
import { Request, Response } from 'express';
import type { PoolClient } from 'pg';
import { query, withTransaction } from '../database/client';
import { exceedsMaximumPeriod, MAX_PERIOD_DAYS } from '../utils/period';

type OrderStatus = 'pendente' | 'aprovada' | 'recusada';

type OrderRow = {
  id: string;
  protocol: string;
  machine_id: string;
  machine_name: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  location: string | null;
  notes: string | null;
  start_date: string;
  end_date: string;
  quantity: number;
  status: OrderStatus;
  rejection_reason: string | null;
  created_at: string;
};

type MachineStockRow = {
  id: string;
  name: string;
  total_units: number;
  maintenance_units: number;
};

type OrderPayload = {
  customer?: unknown;
  items?: unknown;
  period?: unknown;
  deliveryLocation?: unknown;
  notes?: unknown;
  customerName?: unknown;
  customerPhone?: unknown;
  customerEmail?: unknown;
  machineId?: unknown;
  quantity?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  location?: unknown;
};

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 100;

const ORDER_FIELDS = new Set([
  'customer', 'items', 'period', 'deliveryLocation', 'notes',
  'customerName', 'customerPhone', 'customerEmail', 'machineId',
  'quantity', 'startDate', 'endDate', 'location',
]);

const ORDER_SELECT = `
  SELECT s.id::text, s.protocolo AS protocol, s.maquina_id::text AS machine_id,
         m.nome AS machine_name, s.nome_cliente AS customer_name,
         s.telefone_cliente AS customer_phone, s.email_cliente AS customer_email,
         s.local_servico AS location, s.observacoes AS notes, s.data_inicio::text AS start_date,
         s.data_fim::text AS end_date, s.quantidade AS quantity, s.status,
         s.motivo_recusa AS rejection_reason, s.criado_em::text AS created_at
    FROM solicitacoes s
    JOIN maquinas m ON m.id = s.maquina_id`;

function errorResponse(res: Response, status: number, code: string, message: string): void {
  res.status(status).json({ success: false, error: { code, message } });
}

function parseId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  return typeof value === 'string' && /^[1-9]\d*$/.test(value) ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function normalizedPhone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const phone = value.trim();
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 20 ? phone : null;
}

function validEmail(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && value.length <= 255 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value));
}

function positiveInteger(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function statusFromPublic(value: OrderStatus): 'PENDING' | 'APPROVED' | 'REJECTED' {
  return value === 'pendente' ? 'PENDING' : value === 'aprovada' ? 'APPROVED' : 'REJECTED';
}

function orderData(row: OrderRow) {
  return {
    id: row.id,
    protocol: row.protocol,
    machineId: row.machine_id,
    machineName: row.machine_name,
    customer: {
      name: row.customer_name,
      phone: row.customer_phone,
      email: row.customer_email,
    },
    location: row.location,
    notes: row.notes,
    period: { startDate: row.start_date, endDate: row.end_date },
    quantity: row.quantity,
    status: statusFromPublic(row.status),
    rejectionReason: row.rejection_reason,
    createdAt: row.created_at,
  };
}

function parseOrderPayload(body: OrderPayload): { values?: {
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  machineId: string;
  quantity: number;
  startDate: string;
  endDate: string;
  location: string | null;
  notes: string | null;
}; error?: string } {
  const unknownFields = Object.keys(body).filter((field) => !ORDER_FIELDS.has(field));
  if (unknownFields.length > 0) return { error: `Campos nao permitidos: ${unknownFields.join(', ')}.` };

  const customer = isRecord(body.customer)
    ? body.customer
    : { name: body.customerName, phone: body.customerPhone, email: body.customerEmail };
  const period = isRecord(body.period) ? body.period : body;
  const deliveryLocation = isRecord(body.deliveryLocation) ? body.deliveryLocation : undefined;
  const deliveryLocationFields = ['address', 'city', 'state', 'notes'];
  const unknownLocationFields = deliveryLocation
    ? Object.keys(deliveryLocation).filter((field) => !deliveryLocationFields.includes(field))
    : [];
  if (unknownLocationFields.length > 0) return { error: `Campos de deliveryLocation nao permitidos: ${unknownLocationFields.join(', ')}.` };
  const items = Array.isArray(body.items) ? body.items : [{ machineId: body.machineId, quantity: body.quantity }];
  if (items.length !== 1 || !isRecord(items[0])) return { error: 'A solicitacao deve conter exatamente uma maquina.' };

  const item = items[0];
  const customerName = typeof customer.name === 'string' ? customer.name.trim() : '';
  const customerPhone = normalizedPhone(customer.phone);
  const customerEmail = customer.email === undefined || customer.email === '' ? null : customer.email;
  const machineId = parseId(item.machineId);
  const quantity = item.quantity;
  const startDate = period.startDate;
  const endDate = period.endDate;
  const locationValue = deliveryLocation?.address ?? body.location;
  const locationParts = [
    deliveryLocation?.address,
    [deliveryLocation?.city, deliveryLocation?.state].filter((value) => value !== undefined && value !== null && value !== '').join(' / '),
  ];
  const location = deliveryLocation
    ? locationParts.filter((value) => typeof value === 'string' && value.trim()).join(' - ').trim() || null
    : locationValue === undefined || locationValue === null ? null : typeof locationValue === 'string' ? locationValue.trim() : null;

  if (!customerName || customerName.length > 120) return { error: 'customer.name e obrigatorio e deve ter ate 120 caracteres.' };
  if (!customerPhone) return { error: 'customer.phone deve conter entre 8 e 20 digitos.' };
  if (!validEmail(customerEmail)) return { error: 'customer.email deve ser um e-mail valido.' };
  if (!machineId) return { error: 'items[0].machineId deve ser um numero inteiro positivo.' };
  if (!Number.isInteger(quantity) || Number(quantity) <= 0) return { error: 'items[0].quantity deve ser um inteiro maior que zero.' };
  if (!isDate(startDate) || !isDate(endDate)) return { error: 'period.startDate e period.endDate devem estar no formato YYYY-MM-DD.' };
  if (endDate < startDate) return { error: 'endDate deve ser igual ou posterior a startDate.' };
  if (exceedsMaximumPeriod(startDate, endDate)) return { error: `period deve ter no maximo ${MAX_PERIOD_DAYS} dias.` };
  if (deliveryLocation && ![deliveryLocation.address, deliveryLocation.city, deliveryLocation.state].every((value) => value === undefined || value === null || typeof value === 'string')) {
    return { error: 'deliveryLocation.address, city e state devem ser textos.' };
  }
  if (deliveryLocation?.state !== undefined && deliveryLocation.state !== null && String(deliveryLocation.state).trim().length > 2) {
    return { error: 'deliveryLocation.state deve ter ate 2 caracteres.' };
  }
  if (body.location !== undefined && body.location !== null && typeof body.location !== 'string') {
    return { error: 'location deve ser um texto.' };
  }
  if (location !== null && location.length > 160) return { error: 'deliveryLocation.address deve ter ate 160 caracteres.' };
  const noteValues = [body.notes, deliveryLocation?.notes].filter((value) => value !== undefined && value !== null);
  if (noteValues.some((value) => typeof value !== 'string')) return { error: 'notes deve ser um texto.' };
  const notes = noteValues.length === 0 ? null : noteValues.map((value) => String(value).trim()).filter(Boolean).join('\n');
  if (notes !== null && notes.length > 1000) return { error: 'notes deve ter ate 1000 caracteres.' };

  return {
    values: {
      customerName,
      customerPhone,
      customerEmail: typeof customerEmail === 'string' ? customerEmail.trim().toLowerCase() : null,
      machineId,
      quantity: Number(quantity),
      startDate,
      endDate,
      location: location || null,
      notes,
    },
  };
}

function protocol(): string {
  return `REQ-${Date.now().toString(36).toUpperCase()}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

function mapStatus(value: unknown): OrderStatus | null {
  if (value === 'PENDING' || value === 'pendente') return 'pendente';
  if (value === 'APPROVED' || value === 'aprovada') return 'aprovada';
  if (value === 'REJECTED' || value === 'recusada') return 'recusada';
  return null;
}

async function dailyAvailability(client: PoolClient, machineId: string, startDate: string, endDate: string) {
  const result = await client.query<{ day: string; occupied_units: number }>(
    `WITH days AS (
       SELECT generate_series($2::date, $3::date, INTERVAL '1 day')::date AS day
     )
     SELECT days.day::text,
            COALESCE(SUM(a.quantidade), 0)::int AS occupied_units
       FROM days
       LEFT JOIN alocacoes a
         ON a.maquina_id = $1
        AND a.status = 'ativa'
        AND a.data_inicio <= days.day
        AND a.data_fim >= days.day
      GROUP BY days.day
      ORDER BY days.day`,
    [machineId, startDate, endDate],
  );
  return result.rows;
}

function available(machine: MachineStockRow, rows: Array<{ day: string; occupied_units: number }>, quantity: number): boolean {
  const capacity = Math.max(0, machine.total_units - machine.maintenance_units);
  return rows.every((day) => capacity - Number(day.occupied_units) >= quantity);
}

function whatsappNotification(row: OrderRow, message: string) {
  const targetPhone = row.customer_phone.replace(/\D/g, '');
  return {
    targetPhone: row.customer_phone,
    message,
    directLink: targetPhone ? `https://wa.me/${targetPhone}?text=${encodeURIComponent(message)}` : null,
  };
}

export async function createOrderController(req: Request, res: Response): Promise<void> {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as OrderPayload;
  const parsed = parseOrderPayload(body);
  if (parsed.error || !parsed.values) return errorResponse(res, 422, 'INVALID_ORDER', parsed.error ?? 'Solicitacao invalida.');

  const machine = await query<{ id: string }>('SELECT id::text FROM maquinas WHERE id = $1 AND ativo = TRUE', [parsed.values.machineId]);
  if (!machine.rows[0]) return errorResponse(res, 404, 'MACHINE_NOT_FOUND', 'Maquina nao encontrada.');

  const result = await query<OrderRow>(
    `INSERT INTO solicitacoes
      (protocolo, maquina_id, nome_cliente, telefone_cliente, email_cliente,
       local_servico, observacoes, data_inicio, data_fim, quantidade)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id::text, protocolo AS protocol, maquina_id::text AS machine_id,
       (SELECT nome FROM maquinas WHERE id = maquina_id) AS machine_name,
       nome_cliente AS customer_name, telefone_cliente AS customer_phone,
       email_cliente AS customer_email, local_servico AS location,
       observacoes AS notes,
       data_inicio::text AS start_date, data_fim::text AS end_date,
       quantidade AS quantity, status, motivo_recusa AS rejection_reason,
       criado_em::text AS created_at`,
    [protocol(), parsed.values.machineId, parsed.values.customerName, parsed.values.customerPhone,
      parsed.values.customerEmail, parsed.values.location, parsed.values.notes,
      parsed.values.startDate, parsed.values.endDate, parsed.values.quantity],
  );
  const order = result.rows[0];
  res.status(201).json({
    success: true,
    data: {
      orderId: order.id,
      protocol: order.protocol,
      status: statusFromPublic(order.status),
      createdAt: order.created_at,
      message: 'Solicitacao enviada com sucesso. Nossa equipe entrara em contato para confirmar a locacao.',
    },
  });
}

export async function listOrdersController(req: Request, res: Response): Promise<void> {
  const page = positiveInteger(req.query.page, DEFAULT_PAGE);
  const limit = Math.min(positiveInteger(req.query.limit, DEFAULT_LIMIT), MAX_LIMIT);
  const offset = (page - 1) * limit;
  const values: unknown[] = [];
  const filters: string[] = [];
  const status = req.query.status === undefined ? null : mapStatus(req.query.status);
  if (req.query.status !== undefined && !status) return errorResponse(res, 422, 'INVALID_STATUS', 'status deve ser PENDING, APPROVED ou REJECTED.');
  if (status) {
    values.push(status);
    filters.push(`s.status = $${values.length}`);
  }
  if (req.query.startDate !== undefined && (typeof req.query.startDate !== 'string' || !isDate(req.query.startDate))) {
    return errorResponse(res, 422, 'INVALID_PERIOD', 'startDate deve estar no formato YYYY-MM-DD.');
  }
  if (req.query.endDate !== undefined && (typeof req.query.endDate !== 'string' || !isDate(req.query.endDate))) {
    return errorResponse(res, 422, 'INVALID_PERIOD', 'endDate deve estar no formato YYYY-MM-DD.');
  }
  if (typeof req.query.startDate === 'string') {
    values.push(req.query.startDate);
    filters.push(`s.data_inicio >= $${values.length}`);
  }
  if (typeof req.query.endDate === 'string') {
    values.push(req.query.endDate);
    filters.push(`s.data_fim <= $${values.length}`);
  }
  if (typeof req.query.startDate === 'string' && typeof req.query.endDate === 'string' && req.query.endDate < req.query.startDate) {
    return errorResponse(res, 422, 'INVALID_PERIOD', 'endDate deve ser igual ou posterior a startDate.');
  }
  const where = filters.length ? ` WHERE ${filters.join(' AND ')}` : '';
  const countResult = await query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM solicitacoes s${where}`, values);
  const dataValues = [...values, limit, offset];
  const result = await query<OrderRow>(
    `${ORDER_SELECT}${where} ORDER BY s.criado_em DESC, s.id DESC LIMIT $${dataValues.length - 1} OFFSET $${dataValues.length}`,
    dataValues,
  );
  res.status(200).json({
    success: true,
    data: result.rows.map(orderData),
    meta: { page, limit, total: Number(countResult.rows[0]?.total ?? 0) },
  });
}

export async function getOrderController(req: Request, res: Response): Promise<void> {
  const id = parseId(req.params.id);
  if (!id) return errorResponse(res, 400, 'INVALID_ID', 'O ID da solicitacao deve ser um numero inteiro positivo.');
  const result = await query<OrderRow>(`${ORDER_SELECT} WHERE s.id = $1`, [id]);
  const order = result.rows[0];
  if (!order) return errorResponse(res, 404, 'ORDER_NOT_FOUND', 'Solicitacao nao encontrada.');
  if (exceedsMaximumPeriod(order.start_date, order.end_date)) {
    return errorResponse(res, 422, 'ORDER_PERIOD_TOO_LONG', `O periodo da solicitacao excede o limite de ${MAX_PERIOD_DAYS} dias.`);
  }

  const machine = await query<MachineStockRow>(
    `SELECT id::text, nome AS name, quantidade_total AS total_units,
            quantidade_manutencao AS maintenance_units
       FROM maquinas WHERE id = $1`,
    [order.machine_id],
  );
  const stock = machine.rows[0];
  const days = stock ? await query<{ day: string; occupied_units: number }>(
    `WITH days AS (
       SELECT generate_series($2::date, $3::date, INTERVAL '1 day')::date AS day
     )
     SELECT days.day::text, COALESCE(SUM(a.quantidade), 0)::int AS occupied_units
       FROM days LEFT JOIN alocacoes a
         ON a.maquina_id = $1 AND a.status = 'ativa'
        AND a.data_inicio <= days.day AND a.data_fim >= days.day
      GROUP BY days.day ORDER BY days.day`,
    [order.machine_id, order.start_date, order.end_date],
  ) : { rows: [] };
  const availableQuantity = stock ? Math.max(0, stock.total_units - stock.maintenance_units - Math.max(0, ...days.rows.map((day) => Number(day.occupied_units)))) : 0;
  res.status(200).json({ success: true, data: { ...orderData(order), availability: { availableQuantity, canApprove: availableQuantity >= order.quantity } } });
}

export async function approveOrderController(req: Request, res: Response): Promise<void> {
  const id = parseId(req.params.id);
  if (!id) return errorResponse(res, 400, 'INVALID_ID', 'O ID da solicitacao deve ser um numero inteiro positivo.');
  const approvalNotes = req.body?.notes === undefined
    ? undefined
    : typeof req.body.notes === 'string' && req.body.notes.trim().length <= 1000
      ? req.body.notes.trim() || null
      : null;
  if (req.body?.notes !== undefined && approvalNotes === null && req.body.notes !== '') {
    return errorResponse(res, 422, 'INVALID_NOTES', 'notes deve ser um texto com ate 1000 caracteres.');
  }
  const result = await withTransaction(async (client) => {
    const orderResult = await client.query<OrderRow>(`${ORDER_SELECT} WHERE s.id = $1 FOR UPDATE`, [id]);
    const order = orderResult.rows[0];
    if (!order) return { kind: 'not-found' as const };
    if (order.status !== 'pendente') return { kind: 'already-decided' as const, order };
    if (exceedsMaximumPeriod(order.start_date, order.end_date)) return { kind: 'period-too-long' as const };
    const machineResult = await client.query<MachineStockRow>(
      `SELECT id::text, nome AS name, quantidade_total AS total_units,
              quantidade_manutencao AS maintenance_units
         FROM maquinas WHERE id = $1 AND ativo = TRUE FOR UPDATE`,
      [order.machine_id],
    );
    const machine = machineResult.rows[0];
    if (!machine) return { kind: 'machine-not-found' as const };
    const days = await dailyAvailability(client, order.machine_id, order.start_date, order.end_date);
    if (!available(machine, days, order.quantity)) return { kind: 'insufficient-stock' as const, order };
    const allocation = await client.query<{ id: string }>(
      `INSERT INTO alocacoes
        (maquina_id, solicitacao_id, nome_cliente, local_servico, data_inicio, data_fim, quantidade)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id::text`,
      [order.machine_id, order.id, order.customer_name, order.location, order.start_date, order.end_date, order.quantity],
    );
    await client.query(
      approvalNotes === undefined
        ? 'UPDATE solicitacoes SET status = \'aprovada\' WHERE id = $1'
        : 'UPDATE solicitacoes SET status = \'aprovada\', observacoes = $1 WHERE id = $2',
      approvalNotes === undefined ? [id] : [approvalNotes, id],
    );
    const updated = await client.query<OrderRow>(
      `${ORDER_SELECT} WHERE s.id = $1`,
      [id],
    );
    return { kind: 'approved' as const, order: updated.rows[0] ?? order, allocationId: allocation.rows[0]?.id };
  });

  if (result.kind === 'not-found') return errorResponse(res, 404, 'ORDER_NOT_FOUND', 'Solicitacao nao encontrada.');
  if (result.kind === 'already-decided') return errorResponse(res, 409, 'ORDER_ALREADY_DECIDED', 'A solicitacao ja foi analisada.');
  if (result.kind === 'period-too-long') return errorResponse(res, 422, 'ORDER_PERIOD_TOO_LONG', `O periodo da solicitacao excede o limite de ${MAX_PERIOD_DAYS} dias.`);
  if (result.kind === 'machine-not-found') return errorResponse(res, 404, 'MACHINE_NOT_FOUND', 'Maquina da solicitacao nao encontrada.');
  if (result.kind === 'insufficient-stock') return errorResponse(res, 409, 'INSUFFICIENT_STOCK', 'Nao ha unidades livres para todo o periodo solicitado.');

  const order = result.order;
  const message = `Ola ${order.customer_name}! Sua solicitacao ${order.protocol} para ${order.quantity}x ${order.machine_name} (${order.start_date} a ${order.end_date}) foi aprovada pela Alloc.`;
  res.status(200).json({ success: true, data: { orderId: order.id, protocol: order.protocol, status: 'APPROVED', allocationId: result.allocationId, whatsappNotification: whatsappNotification(order, message) } });
}

export async function rejectOrderController(req: Request, res: Response): Promise<void> {
  const id = parseId(req.params.id);
  if (!id) return errorResponse(res, 400, 'INVALID_ID', 'O ID da solicitacao deve ser um numero inteiro positivo.');
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (!reason || reason.length > 500) return errorResponse(res, 422, 'INVALID_REASON', 'reason e obrigatorio e deve ter ate 500 caracteres.');

  const result = await withTransaction(async (client) => {
    const orderResult = await client.query<OrderRow>(`${ORDER_SELECT} WHERE s.id = $1 FOR UPDATE`, [id]);
    const order = orderResult.rows[0];
    if (!order) return { kind: 'not-found' as const };
    if (order.status !== 'pendente') return { kind: 'already-decided' as const };
    await client.query('UPDATE solicitacoes SET status = \'recusada\', motivo_recusa = $1 WHERE id = $2', [reason, id]);
    return { kind: 'rejected' as const, order: { ...order, rejection_reason: reason, status: 'recusada' as const } };
  });

  if (result.kind === 'not-found') return errorResponse(res, 404, 'ORDER_NOT_FOUND', 'Solicitacao nao encontrada.');
  if (result.kind === 'already-decided') return errorResponse(res, 409, 'ORDER_ALREADY_DECIDED', 'A solicitacao ja foi analisada.');
  const order = result.order;
  const message = `Ola ${order.customer_name}. A solicitacao ${order.protocol} foi recusada. Motivo: ${order.rejection_reason}`;
  res.status(200).json({ success: true, data: { orderId: order.id, protocol: order.protocol, status: 'REJECTED', reason: order.rejection_reason, whatsappNotification: whatsappNotification(order, message) } });
}
