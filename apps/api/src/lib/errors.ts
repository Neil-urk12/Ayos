import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

/**
 * Error codes match the Firebase codes the apps already turn into messages
 * ('auth/invalid-credential', 'permission-denied', 'not-found', ...).
 */
export class ApiError extends HTTPException {
  constructor(
    status: ContentfulStatusCode,
    readonly code: string,
    message: string,
  ) {
    super(status, { message });
  }
}

export const denied = (message = 'You don’t have permission to do that.') =>
  new ApiError(403, 'permission-denied', message);
export const notFound = (message = 'Not found.') => new ApiError(404, 'not-found', message);
export const unauthenticated = () => new ApiError(401, 'unauthenticated', 'Sign in to continue.');
export const invalid = (message: string) => new ApiError(400, 'invalid-argument', message);
export const conflict = (code: string, message: string) => new ApiError(409, code, message);
