import { httpErrorFromStatus } from '../http.js';
import { resolveBaseUrl } from '../result.js';
import { parseKimiQuota, quotaDetail } from './coding-plan.js';

export const meta = {
  id: 'kimi-coding',
  label: 'Kimi Coding Plan',
  credKind: 'api-key',
  supportedKinds: ['api-key'],
  defaultOrigin: 'https://api.kimi.com',
  hosts: ['api.kimi.com'],
};

export async function query(record, ctx) {
  const { origin } = resolveBaseUrl(record.env?.BALANCE_HUB_BASE_URL, meta.defaultOrigin, meta.hosts);
  const { status, json } = await ctx.fetchJson(`${origin}/coding/v1/usages`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${record.key.trim()}` },
    timeoutMs: ctx.timeoutMs,
    maxBytes: ctx.maxBytes,
    signal: ctx.signal,
  });

  if (status >= 400) {
    throw httpErrorFromStatus(status, json?.error?.message || json?.message);
  }

  const { windows, plan } = parseKimiQuota(json);
  return {
    status: 'ok',
    currency: 'credits',
    windows,
    detail: quotaDetail(windows, plan ? { plan } : {}),
  };
}
