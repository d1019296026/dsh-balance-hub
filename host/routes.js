import { PROVIDER_ORDER } from './providers.js';
import {
  deleteProviderCredential,
  describeAllCredentials,
  saveProviderCredential,
} from './credentials.js';
import { BalanceError, redact } from './result.js';

const MAX_REQUEST_BODY_BYTES = 16_384;
const FULL_REFRESH_MIN_INTERVAL_MS = 10_000;

function legacyConnection(ctx) {
  try {
    return (typeof ctx.get === 'function' ? ctx.get('connection') : undefined) ?? Reflect.get(ctx, 'connection');
  } catch {
    return undefined;
  }
}

/**
 * Register a protected route following DSH's authenticated webServer pattern.
 * @param {any} ctx
 * @param {{ kind: 'exact' | 'prefix', path: string, handler: Function }} route
 */
export function registerProtectedRoute(ctx, route) {
  const protectedRoute = {
    ...route,
    auth: 'required',
    handler: (request, response, peer) => {
      const connection = legacyConnection(ctx);
      const rejection =
        typeof connection?.requestRejection === 'function'
          ? connection.requestRejection(request)
          : peer?.signal?.aborted === false
            ? undefined
            : 403;
      if (rejection === undefined) return route.handler(request, response);
      response.writeHead(rejection, {
        'Cache-Control': 'no-store',
        'Content-Type': 'text/plain; charset=utf-8',
      });
      response.end(rejection === 401 ? 'unauthorized' : 'forbidden');
    },
  };
  return ctx.webServer.register(protectedRoute);
}

/**
 * Send a JSON response with no-store caching.
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {unknown} payload
 */
function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

/**
 * Read and validate an application/json request body up to 16 KiB.
 * @param {import('node:http').IncomingMessage} req
 * @param {{ optional?: boolean }} [options]
 */
async function readJsonBody(req, { optional = false } = {}) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    size += buf.length;
    if (size > MAX_REQUEST_BODY_BYTES) {
      throw new BalanceError('unsupported', 'PAYLOAD_TOO_LARGE', 'Request body exceeds 16 KiB', false);
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    if (optional) return {};
    throw new BalanceError('unsupported', 'EMPTY_BODY', 'Request body is required', false);
  }
  const ct = String(req.headers['content-type'] || '').toLowerCase();
  if (!ct.includes('application/json')) {
    throw new BalanceError('unsupported', 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json', false);
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new BalanceError('unsupported', 'INVALID_JSON', 'Malformed JSON body', false);
  }
}

/**
 * Register all /api/balance-hub/* routes on ctx.webServer.
 * @param {any} ctx
 * @param {ReturnType<import('./registry.js').createRegistry>} registry
 * @param {Record<string, any>} adapters
 * @param {ReturnType<import('./scheduler.js').createScheduler>} [scheduler]
 * @param {ReturnType<import('./preferences.js').createPreferences>} [preferences]
 */
export function registerRoutes(ctx, registry, adapters, scheduler, preferences) {
  let lastFullRefreshAt = 0;

  ctx.effect(() => registerProtectedRoute(ctx, {
    kind: 'exact',
    path: '/api/balance-hub/state',
    handler: async (req, res) => {
      if (req.method !== 'GET') {
        sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'GET required' } });
        return;
      }
      sendJson(res, 200, await registry.getStateSnapshot());
    },
  }), 'dsh-balance-hub: state route');

  ctx.effect(() => registerProtectedRoute(ctx, {
    kind: 'exact',
    path: '/api/balance-hub/refresh',
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'POST required' } });
        return;
      }
      let body;
      try {
        body = await readJsonBody(req, { optional: true });
      } catch (err) {
        const status = err.code === 'PAYLOAD_TOO_LARGE' ? 413 : err.code === 'UNSUPPORTED_MEDIA_TYPE' ? 415 : 400;
        sendJson(res, status, { error: { code: err.code, message: redact(err.message) } });
        return;
      }

      const provider = typeof body?.provider === 'string' && body.provider.trim() ? body.provider.trim() : undefined;
      if (provider && !adapters[provider]) {
        sendJson(res, 400, { error: { code: 'UNKNOWN_PROVIDER', message: `Unknown provider "${provider}"` } });
        return;
      }

      if (!provider) {
        const now = Date.now();
        const elapsed = now - lastFullRefreshAt;
        if (elapsed < FULL_REFRESH_MIN_INTERVAL_MS) {
          sendJson(res, 429, {
            error: {
              code: 'RATE_LIMITED',
              message: 'Please wait before refreshing all providers again',
              retryAfterMs: FULL_REFRESH_MIN_INTERVAL_MS - elapsed,
            },
          });
          return;
        }
        lastFullRefreshAt = now;
        PROVIDER_ORDER.forEach((id) => registry.invalidate(id));
        const state = await registry.queryAll({ force: true });
        sendJson(res, 200, state);
        return;
      }

      registry.invalidate(provider);
      await registry.queryOne(provider, { force: true });
      sendJson(res, 200, await registry.getStateSnapshot());
    },
  }), 'dsh-balance-hub: refresh route');

  ctx.effect(() => registerProtectedRoute(ctx, {
    kind: 'prefix',
    path: '/api/balance-hub/credentials',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const pathname = url.pathname.replace(/\/+$/, '');
      const prefix = '/api/balance-hub/credentials';

      if (pathname === prefix) {
        if (req.method !== 'GET') {
          sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'GET required' } });
          return;
        }
        const list = typeof registry.describeCredentials === 'function'
          ? await registry.describeCredentials()
          : await describeAllCredentials(ctx, adapters);
        sendJson(res, 200, list);
        return;
      }

      const rest = pathname.slice(prefix.length + 1).split('/');
      const id = rest[0] ? decodeURIComponent(rest[0]) : '';
      const action = rest[1];
      if (!id || rest.length > 2 || (rest.length === 2 && action !== 'verify')) {
        sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'Route not found' } });
        return;
      }
      const adapter = adapters[id];
      if (!adapter) {
        sendJson(res, 404, { error: { code: 'UNKNOWN_PROVIDER', message: `Unknown provider "${id}"` } });
        return;
      }

      if (action === 'verify') {
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'POST required' } });
          return;
        }
        registry.invalidate(id);
        const result = await registry.queryOne(id, { force: true });
        sendJson(res, 200, { result, state: await registry.getStateSnapshot() });
        return;
      }

      if (req.method === 'PUT') {
        let body;
        try {
          body = await readJsonBody(req);
          await saveProviderCredential(ctx, id, adapter, body);
        } catch (err) {
          const status = err.code === 'PAYLOAD_TOO_LARGE' ? 413 : err.code === 'UNSUPPORTED_MEDIA_TYPE' ? 415 : 400;
          sendJson(res, status, { error: { code: err.code ?? 'INVALID_REQUEST', message: redact(err.message) } });
          return;
        }
        registry.invalidate(id);
        registry.resetSpendSnapshot?.(id);
        const result = await registry.queryOne(id, { force: true });
        sendJson(res, 200, { ok: true, result, state: await registry.getStateSnapshot() });
        return;
      }

      if (req.method === 'DELETE') {
        await deleteProviderCredential(ctx, id);
        registry.invalidate(id);
        registry.resetSpendSnapshot?.(id);
        sendJson(res, 200, { ok: true, state: await registry.getStateSnapshot() });
        return;
      }

      sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' } });
    },
  }), 'dsh-balance-hub: credentials routes');

  ctx.effect(() => registerProtectedRoute(ctx, {
    kind: 'exact',
    path: '/api/balance-hub/schedule',
    handler: async (req, res) => {
      if (!scheduler) {
        sendJson(res, 501, { error: { code: 'SCHEDULER_UNAVAILABLE', message: 'Scheduler is not configured' } });
        return;
      }
      if (req.method === 'GET') {
        sendJson(res, 200, scheduler.getScheduleState());
        return;
      }
      if (req.method !== 'PUT' && req.method !== 'POST') {
        sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'GET or PUT required' } });
        return;
      }
      let schedule;
      try {
        const body = await readJsonBody(req);
        schedule = await scheduler.updateSchedule(body);
      } catch (err) {
        const status = err.code === 'PAYLOAD_TOO_LARGE' ? 413 : err.code === 'UNSUPPORTED_MEDIA_TYPE' ? 415 : 400;
        sendJson(res, status, { error: { code: err.code ?? 'INVALID_REQUEST', message: redact(err.message) } });
        return;
      }
      sendJson(res, 200, { ok: true, schedule, state: await registry.getStateSnapshot() });
    },
  }), 'dsh-balance-hub: schedule route');

  ctx.effect(() => registerProtectedRoute(ctx, {
    kind: 'exact',
    path: '/api/balance-hub/preferences',
    handler: async (req, res) => {
      if (!preferences) {
        sendJson(res, 501, { error: { code: 'PREFERENCES_UNAVAILABLE', message: 'Preferences are not configured' } });
        return;
      }
      if (req.method === 'GET') {
        sendJson(res, 200, preferences.getState());
        return;
      }
      if (req.method !== 'PUT' && req.method !== 'POST') {
        sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'GET or PUT required' } });
        return;
      }
      let result;
      try {
        const body = await readJsonBody(req);
        result = preferences.update(body);
      } catch (err) {
        const status = err.code === 'PAYLOAD_TOO_LARGE' ? 413 : err.code === 'UNSUPPORTED_MEDIA_TYPE' ? 415 : 400;
        sendJson(res, status, { error: { code: err.code ?? 'INVALID_REQUEST', message: redact(err.message) } });
        return;
      }
      for (const id of result.changedIds) {
        registry.invalidate(id);
      }
      sendJson(res, 200, { ok: true, preferences: result.state, state: await registry.getStateSnapshot() });
    },
  }), 'dsh-balance-hub: preferences route');
}
