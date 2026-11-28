import { httpErrorFromStatus } from '../http.js';
import { BalanceError, resolveBaseUrl } from '../result.js';
import { parseGlmQuota, quotaDetail } from './coding-plan.js';

export const meta = {
  id: 'zhipu-coding',
  label: '智谱 Coding Plan',
  credKind: 'api-key',
  supportedKinds: ['api-key'],
  defaultOrigin: 'https://open.bigmodel.cn',
  hosts: ['open.bigmodel.cn', 'bigmodel.cn', 'api.z.ai', 'z.ai'],
};

export async function query(record, ctx) {
  const { origin } = resolveBaseUrl(record.env?.BALANCE_HUB_BASE_URL, meta.defaultOrigin, meta.hosts);
  const { status, json } = await ctx.fetchJson(`${origin}/api/monitor/usage/quota/limit`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${record.key.trim()}` },
    timeoutMs: ctx.timeoutMs,
    maxBytes: ctx.maxBytes,
    signal: ctx.signal,
  });

  if (status >= 400) {
    throw httpErrorFromStatus(status, json?.msg || json?.message);
  }
  if (json?.code === 1000 || json?.code === 401) {
    throw new BalanceError('auth_failed', `ZHIPU_${json.code}`, json?.msg || 'Authentication failed', false);
  }

  const { windows, plan } = parseGlmQuota(json);
  return {
    status: 'ok',
    currency: 'credits',
    windows,
    detail: quotaDetail(windows, plan ? { plan } : {}),
  };
}
