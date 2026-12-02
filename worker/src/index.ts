import type { Env } from './env';
import { ApiError, internalError, methodNotAllowed, notFound } from './errors';
import { handleHealth, handleHistory } from './handlers';
import { errorResponse, preflightResponse } from './http';
import { runScheduledCollect } from './schedule';

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (request.method === 'OPTIONS') return preflightResponse();
  if (request.method !== 'GET') throw methodNotAllowed();

  const { pathname } = new URL(request.url);
  if (pathname === '/v1/history') return handleHistory(request, env, ctx);
  if (pathname === '/v1/health') return handleHealth(request, env, ctx);
  throw notFound();
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    try {
      return await route(request, env, ctx);
    } catch (error) {
      if (error instanceof ApiError) {
        return errorResponse(error);
      }
      console.error('unhandled error', error);
      return errorResponse(internalError());
    }
  },

  async scheduled(controller, env, ctx): Promise<void> {
    ctx.waitUntil(runScheduledCollect(env, controller.cron));
  },
} satisfies ExportedHandler<Env>;
