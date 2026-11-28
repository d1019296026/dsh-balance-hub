import { httpErrorFromStatus } from '../http.js';
import { BalanceError, resolveBaseUrl, roundMoney } from '../result.js';

export const meta = {
  id: 'mimo',
  label: '小米 MiMo',
  credKind: 'api-key',
  supportedKinds: ['api-key'],
  defaultOrigin: 'https://api.xiaomimimo.com',
  hosts: ['api.xiaomimimo.com'],
};

export async function query(record, ctx) {
  const { origin } = resolveBaseUrl(record.env?.BALANCE_HUB_BASE_URL, meta.defaultOrigin, meta.hosts);
  const { status, json } = await ctx.fetchJson(`${origin}/v1/platform/balance`, {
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
    throw new BalanceError('parse_error', 'MISSING_BALANCE_INFOS', 'Missing balance_infos in MiMo response', false);
  }

  const picked = infos.find((item) => item?.currency === 'CNY') ?? infos[0];
  const totalBalance = roundMoney(picked?.total_available);
  if (totalBalance === undefined) {
    throw new BalanceError('parse_error', 'MISSING_TOTAL_AVAILABLE', 'Missing total_available in MiMo response', false);
  }

  const detail = {
    is_available: String(Boolean(json.is_available)),
  };
  const creditLimit = roundMoney(picked.credit_limit);
  if (creditLimit !== undefined) detail.credit_limit = creditLimit;

  return {
    status: 'ok',
    currency: picked.currency === 'USD' ? 'USD' : 'CNY',
    totalBalance,
    cashBalance: roundMoney(picked.cash_balance),
    grantedBalance: roundMoney(picked.gift_balance),
    frozenBalance: roundMoney(picked.frozen_balance),
    creditLimit: roundMoney(picked.credit_available),
    detail,
  };
}
