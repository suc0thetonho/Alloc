import dotenv from 'dotenv';
import path from 'path';

// Carrega variáveis do arquivo .env
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const nodeEnv = process.env.NODE_ENV || 'development';
const corsOrigin = process.env.CORS_ORIGIN || (nodeEnv === 'production' ? '' : '*');
const configuredJwtSecret = process.env.JWT_SECRET?.trim();
const insecureJwtSecrets = new Set([
  'dev-only-change-this-secret',
  'replace-with-a-long-random-secret',
  'replace-with-a-long-random-staging-secret',
  'change-this-secret-in-production',
]);

if (nodeEnv === 'production' && (!corsOrigin || corsOrigin === '*')) {
  throw new Error('CORS_ORIGIN deve ser configurado explicitamente em producao.');
}

if (nodeEnv === 'production' && (!configuredJwtSecret || configuredJwtSecret.length < 32 || insecureJwtSecrets.has(configuredJwtSecret))) {
  throw new Error('JWT_SECRET deve ser configurado com um segredo aleatorio de pelo menos 32 caracteres em producao.');
}

export const env = {
  PORT: Number(process.env.PORT) || 3000,
  NODE_ENV: nodeEnv,
  CORS_ORIGIN: corsOrigin,
  DATABASE_URL: process.env.DATABASE_URL,
  DB_POOL_MAX: Number(process.env.DB_POOL_MAX) || 10,
  JWT_SECRET: configuredJwtSecret || 'dev-only-change-this-secret',
  JWT_EXPIRES_IN_SECONDS: Number(process.env.JWT_EXPIRES_IN_SECONDS) || 3600,
  TRUST_PROXY_HOPS: Number(process.env.TRUST_PROXY_HOPS) || 0,
};
