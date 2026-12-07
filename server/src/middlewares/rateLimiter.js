export function createRateLimiter({
  windowMs = 60 * 1000,
  max = 300,
  message = 'Quá nhiều yêu cầu trong thời gian ngắn. Vui lòng thử lại sau ít phút.',
  now = () => Date.now(),
} = {}) {
  const hits = new Map();

  return function rateLimitMiddleware(req, res, next) {
    const key = String(req.ip || req.socket?.remoteAddress || 'unknown');
    const currentTime = now();
    const entry = hits.get(key);

    if (!entry || currentTime - entry.windowStart >= windowMs) {
      hits.set(key, { count: 1, windowStart: currentTime });
      if (hits.size > 5000) {
        for (const [k, v] of hits.entries()) {
          if (currentTime - v.windowStart >= windowMs) hits.delete(k);
        }
      }
      return next();
    }

    entry.count += 1;
    if (entry.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.windowStart + windowMs - currentTime) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        success: false,
        message,
      });
    }

    return next();
  };
}
