import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { SESSION_COOKIE } from '../lib/auth-constants';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function tokensMatch(expected: string | undefined, submitted: string | undefined): boolean {
  if (!expected || !submitted) return false;
  const expectedBuffer = Buffer.from(expected);
  const submittedBuffer = Buffer.from(submitted);
  return expectedBuffer.length === submittedBuffer.length &&
    timingSafeEqual(expectedBuffer, submittedBuffer);
}

export function csrfProtectionMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (
    SAFE_METHODS.has(req.method) ||
    !req.path.startsWith('/api/') ||
    !req.user ||
    req.headers.authorization?.startsWith('Bearer ') ||
    !req.cookies?.[SESSION_COOKIE]
  ) {
    next();
    return;
  }

  const expected = (res.locals as { csrfToken?: string }).csrfToken;
  if (!tokensMatch(expected, req.get('X-CSRF-Token'))) {
    res.status(403).json({ error: 'A valid CSRF token is required.' });
    return;
  }

  next();
}
