import { NextFunction, Request, Response } from 'express';
import { query } from '../database/client';

export type RateLimiterOptions = {
  windowMs: number;
  max: number;
  message?: string;
};

export function createRateLimiter(options: RateLimiterOptions) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';

    try {
      const result = await query<{ count: number; retry_after: number }>(
        `WITH expired AS (
           DELETE FROM rate_limit_buckets
            WHERE reset_at <= NOW() - INTERVAL '5 minutes'
           RETURNING bucket_key
         )
         INSERT INTO rate_limit_buckets (bucket_key, count, reset_at)
         VALUES ($1, 1, NOW() + ($2 * INTERVAL '1 millisecond'))
         ON CONFLICT (bucket_key) DO UPDATE
           SET count = CASE
                         WHEN rate_limit_buckets.reset_at <= NOW() THEN 1
                         ELSE rate_limit_buckets.count + 1
                       END,
               reset_at = CASE
                            WHEN rate_limit_buckets.reset_at <= NOW()
                              THEN NOW() + ($2 * INTERVAL '1 millisecond')
                            ELSE rate_limit_buckets.reset_at
                          END
         RETURNING count, GREATEST(0, CEIL(EXTRACT(EPOCH FROM (reset_at - NOW()))))::int AS retry_after`,
        [`orders:${key}`, options.windowMs],
      );
      const bucket = result.rows[0];
      if (!bucket) throw new Error('Rate limit bucket was not returned.');

      res.setHeader('X-RateLimit-Limit', options.max);
      res.setHeader('X-RateLimit-Remaining', Math.max(0, options.max - Number(bucket.count)));

      if (Number(bucket.count) > options.max) {
        res.setHeader('Retry-After', Number(bucket.retry_after));
        res.status(429).json({
          success: false,
          error: {
            code: 'RATE_LIMITED',
            message: options.message ?? 'Muitas tentativas. Tente novamente mais tarde.',
          },
        });
        return;
      }

      next();
    } catch (error) {
      console.error('Falha no rate limit:', error);
      res.status(503).json({
        success: false,
        error: { code: 'RATE_LIMIT_UNAVAILABLE', message: 'O servico esta temporariamente indisponivel.' },
      });
    }
  };
}
