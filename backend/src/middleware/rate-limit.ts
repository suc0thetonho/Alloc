import { NextFunction, Request, Response } from 'express';

type Bucket = { count: number; resetAt: number };

export type RateLimiterOptions = {
  windowMs: number;
  max: number;
  message?: string;
};

export function createRateLimiter(options: RateLimiterOptions) {
  const buckets = new Map<string, Bucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const current = buckets.get(key);
    const bucket = !current || current.resetAt <= now
      ? { count: 0, resetAt: now + options.windowMs }
      : current;

    bucket.count += 1;
    buckets.set(key, bucket);
    res.setHeader('X-RateLimit-Limit', options.max);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, options.max - bucket.count));

    if (bucket.count > options.max) {
      res.setHeader('Retry-After', Math.ceil((bucket.resetAt - now) / 1000));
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
  };
}
