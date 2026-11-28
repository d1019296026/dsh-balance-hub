import { httpErrorFromStatus } from '../http.js';
import { BalanceError, resolveBaseUrl } from '../result.js';
import { parseMiniMaxQuota, quotaDetail } from './coding-plan.js';

export const meta = {
  id: 'minimax-coding',
  label: 'MiniMax Coding Plan',
  credKind: 'api-key',
  supportedKinds: ['api-key'],
  defaultOrigin: 'https://api.minimaxi.com',
  hosts: ['api.minimaxi.com', 'www.minimaxi.com', 'api.minimax.io', 'api.minimax.cn'],
};

export async function query(record, ctx) {
  const { origin } = resolveBaseUrl(record.env?.BALANCE_HUB_BASE_URL, meta.defaultOrigin, meta.hosts);
  const { status, json } = await ctx.fetchJson(`${origin}/v1/token_plan/remains`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${record.key.trim()}` },
    timeoutMs: ctx.timeoutMs,
    maxBytes: ctx.maxBytes,
    signal: ctx.signal,
  });

  if (status >= 400) {
    throw httpErrorFromStatus(status, json?.base_resp?.status_msg || json?.message);
  }
  const code = json?.base_resp?.status_code;
  if (code !== undefined && code !== 0) {
    const msg = json?.base_resp?.status_msg || `status_code=${code}`;
    if (code === 1004 || code === 2049) {
      throw new BalanceError('auth_failed', `MINIMAX_${code}`, msg, false);
    }
    throw new BalanceError('upstream_error', `MINIMAX_${code}`, msg, true);
  }

  const { windows, models } = parseMiniMaxQuota(json);
  return {
    status: 'ok',
    currency: 'credits',
    windows,
    detail: quotaDetail(windows, {
      planType: 'Token Plan',
      ...(models ? { models } : {}),
    }),
  };
}
