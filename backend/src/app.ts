import express, { Application, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import { env } from './config/env';
import routes from './routes';
import healthRoutes from './routes/health.routes';

const app: Application = express();

// Middlewares essenciais
app.set('trust proxy', env.TRUST_PROXY_HOPS);
app.use(cors({ origin: env.CORS_ORIGIN }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Rota direta de health check (útil para cloud health checks / load balancers)
app.use('/health', healthRoutes);

// Rota prefixada com /api
app.use('/api', routes);

// Middleware de rota não encontrada (404)
app.use((_req: Request, res: Response) => {
  res.status(404).json({
    status: 'error',
    message: 'Rota não encontrada.',
  });
});

// Middleware de tratamento global de erros
app.use((err: Error & { status?: number; type?: string }, _req: Request, res: Response, _next: NextFunction) => {
  if (err.type === 'entity.parse.failed') {
    res.status(400).json({
      success: false,
      error: { code: 'INVALID_JSON', message: 'O corpo da requisicao deve conter JSON valido.' },
    });
    return;
  }
  console.error('Erro não tratado:', err);
  res.status(500).json({
    status: 'error',
    message: 'Erro interno do servidor.',
  });
});

export default app;
