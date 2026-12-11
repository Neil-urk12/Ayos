import type { Hook } from '@hono/zod-validator';

import { invalid } from './errors';

/** zValidator hook: answer a bad body with our error shape instead of zod's. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const validate: Hook<any, any, any> = (result) => {
  if (!result.success) {
    const issue = result.error.issues[0];
    throw invalid(
      issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'Invalid request.',
    );
  }
};
