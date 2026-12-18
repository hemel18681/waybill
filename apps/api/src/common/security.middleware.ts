import { ForbiddenException, UnsupportedMediaTypeException } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * CSRF defence without tokens. Every state-changing request must
 *  1. be JSON: a form on another site can't send `Content-Type: application/json`
 *     without a CORS preflight, which this API never approves; and
 *  2. come from an allowed Origin when the browser sends one.
 * Together with SameSite=Lax cookies this blocks cross-site requests.
 * The scheduled-run endpoint is exempt: it is checked by its Bearer secret instead.
 */
export function securityMiddleware(allowedOrigins: string[], exemptPaths: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!MUTATING.has(req.method) || exemptPaths.includes(req.path)) return next();
    const type = (req.headers['content-type'] ?? '').toLowerCase();
    if (!type.startsWith('application/json')) {
      return next(new UnsupportedMediaTypeException('Send JSON with Content-Type: application/json'));
    }
    const origin = req.headers.origin;
    if (origin && !allowedOrigins.includes(origin)) {
      return next(new ForbiddenException('Request origin not allowed'));
    }
    next();
  };
}
