import { Router } from 'express';
import { createOrderController } from '../controllers/orders.controller';
import { createRateLimiter } from '../middleware/rate-limit';

const ordersRoutes = Router();

ordersRoutes.post('/', createRateLimiter({
  windowMs: 60_000,
  max: 20,
  message: 'Limite de solicitacoes atingido. Aguarde um minuto antes de tentar novamente.',
}), createOrderController);

export default ordersRoutes;
