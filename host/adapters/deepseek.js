import { httpErrorFromStatus } from '../http.js';
import { BalanceError, resolveBaseUrl, roundMoney } from '../result.js';

export const meta = {
  id: 'deepseek',
  label: 'DeepSeek',
  credKind: 'api-key',
  supportedKinds: ['api-key'],
  defaultOrigin: 'https://api.deepseek.com',
  hosts: ['api.deepseek.com'],
  spendMode: 'balance-delta',
};

export async function query(record, ctx) {
  const { origin } = resolveBaseUrl(record.env?.BALANCE_HUB_BASE_URL, meta.defaultOrigin, meta.hosts);
  const { status, json } = await ctx.fetchJson(`${origin}/user/balance`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${record.key}` },
    timeoutMs: ctx.timeoutMs,
    maxBytes: ctx.maxBytes,
    signal: ctx.signal,
  });

  if (status >= 400) {
    throw httpErrorFromStatus(status, json?.error?.message || json?.message);
  }

  const infos = Array.isArray(json?.balance_infos) ? json.balance_infos : null;
  if (!infos || infos.length === 0) {
    throw new BalanceError('parse_error', 'MISSING_BALANCE_INFOS', 'Missing balance_infos in DeepSeek response', false);
  }

  const picked = infos.find((item) => item?.currency === 'CNY') ?? infos[0];
  const totalBalance = roundMoney(picked?.total_balance);
  if (totalBalance === undefined) {
    throw new BalanceError('parse_error', 'MISSING_TOTAL_BALANCE', 'Missing total_balance in DeepSeek response', false);
  }

  return {
    status: 'ok',
    currency: picked.currency === 'USD' ? 'USD' : 'CNY',
    totalBalance,
    cashBalance: roundMoney(picked.topup_balance),
    grantedBalance: roundMoney(picked.granted_balance),
    detail: {
      is_available: String(Boolean(json.is_available)),
      currencies: infos.map((i) => `${i.currency}:${i.total_balance}`).join(', '),
    },
  };
}
