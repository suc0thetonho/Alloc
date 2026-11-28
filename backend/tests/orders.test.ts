import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { query, withTransaction } from '../src/database/client';
import { createAdminToken } from '../src/auth/token';

vi.mock('../src/database/client', () => ({ query: vi.fn(), withTransaction: vi.fn() }));

const mockedQuery = vi.mocked(query);
const mockedWithTransaction = vi.mocked(withTransaction);
const adminToken = createAdminToken({ id: '1', email: 'admin@alloc.local' });

const orderRow = {
  id: '21',
  protocol: 'REQ-TEST-001',
  machine_id: '7',
  machine_name: 'Retroescavadeira',
  customer_name: 'Obra Teste',
  customer_phone: '(81) 99999-0000',
  customer_email: 'obra@example.com',
  location: 'Pesqueira/PE',
  notes: null,
  start_date: '2026-12-10',
  end_date: '2026-12-12',
  quantity: 1,
  status: 'pendente',
  rejection_reason: null,
  created_at: '2026-11-28T12:00:00.000Z',
};

beforeEach(() => {
  mockedQuery.mockReset();
  mockedWithTransaction.mockReset();
  mockedWithTransaction.mockImplementation(async (callback) => callback({ query: mockedQuery } as never));
});

describe('Orders API', () => {
  it('cria uma solicitacao publica pendente sem reservar estoque', async () => {
    mockedQuery
      .mockResolvedValueOnce({ rows: [{ id: '7' }], rowCount: 1 } as never)
      .mockResolvedValueOnce({ rows: [orderRow], rowCount: 1 } as never);

    const response = await request(app)
      .post('/api/v1/orders')
      .send({
        customer: { name: 'Obra Teste', phone: '(81) 99999-0000', email: 'obra@example.com' },
        items: [{ machineId: 7, quantity: 1 }],
        period: { startDate: '2026-12-10', endDate: '2026-12-12' },
        deliveryLocation: { address: 'Pesqueira/PE' },
      });

    expect(response.status).toBe(201);
    expect(response.body.data).toEqual(expect.objectContaining({ protocol: 'REQ-TEST-001', status: 'PENDING' }));
    expect(mockedQuery).toHaveBeenCalledTimes(2);
    expect(mockedQuery.mock.calls[1][0]).toContain('INSERT INTO solicitacoes');
    expect(mockedQuery.mock.calls[1][0]).not.toContain('alocacoes');
  });

  it('valida os campos do pedido antes de consultar o banco', async () => {
    const response = await request(app)
      .post('/api/v1/orders')
      .send({ customer: { name: 'Cliente', phone: '123' }, items: [{ machineId: 7, quantity: 0 }] });

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('INVALID_ORDER');
    expect(mockedQuery).not.toHaveBeenCalled();
  });

  it('lista solicitacoes somente para o administrador', async () => {
    mockedQuery.mockResolvedValueOnce({ rows: [orderRow], rowCount: 1 } as never);

    const response = await request(app)
      .get('/api/v1/admin/orders?status=PENDING')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(response.status).toBe(200);
    expect(response.body.data[0]).toEqual(expect.objectContaining({ protocol: 'REQ-TEST-001', status: 'PENDING' }));
  });

  it('aprova com lock da solicitacao e da maquina, criando uma alocacao', async () => {
    mockedQuery
      .mockResolvedValueOnce({ rows: [orderRow], rowCount: 1 } as never)
      .mockResolvedValueOnce({ rows: [{ id: '7', name: 'Retroescavadeira', total_units: 3, maintenance_units: 1 }], rowCount: 1 } as never)
      .mockResolvedValueOnce({ rows: [{ day: '2026-12-10', occupied_units: 1 }, { day: '2026-12-11', occupied_units: 1 }], rowCount: 2 } as never)
      .mockResolvedValueOnce({ rows: [{ id: '99' }], rowCount: 1 } as never)
      .mockResolvedValueOnce({ rows: [], rowCount: 1 } as never)
      .mockResolvedValueOnce({ rows: [{ ...orderRow, status: 'aprovada' }], rowCount: 1 } as never);

    const response = await request(app)
      .patch('/api/v1/admin/orders/21/approve')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual(expect.objectContaining({ orderId: '21', allocationId: '99', status: 'APPROVED' }));
    expect(response.body.data.whatsappNotification.directLink).toContain('wa.me/81999990000');
    expect(mockedQuery.mock.calls[0][0]).toContain('FOR UPDATE');
    expect(mockedQuery.mock.calls[1][0]).toContain('FOR UPDATE');
  });

  it('nao aprova novamente uma solicitacao ja decidida', async () => {
    mockedQuery.mockResolvedValueOnce({ rows: [{ ...orderRow, status: 'aprovada' }], rowCount: 1 } as never);

    const response = await request(app)
      .patch('/api/v1/admin/orders/21/approve')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('ORDER_ALREADY_DECIDED');
    expect(mockedQuery).toHaveBeenCalledTimes(1);
  });

  it('recusa uma solicitacao sem criar alocacao', async () => {
    mockedQuery.mockResolvedValueOnce({ rows: [orderRow], rowCount: 1 } as never);

    const response = await request(app)
      .patch('/api/v1/admin/orders/21/reject')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Sem estoque para o periodo.' });

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual(expect.objectContaining({ orderId: '21', status: 'REJECTED', reason: 'Sem estoque para o periodo.' }));
    expect(mockedQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO alocacoes'))).toBe(false);
    expect(mockedQuery.mock.calls.some(([sql]) => String(sql).includes('UPDATE solicitacoes'))).toBe(true);
  });
});
