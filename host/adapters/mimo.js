import { httpErrorFromStatus } from '../http.js';
import { BalanceError, resolveBaseUrl, roundMoney, toFiniteNumber } from '../result.js';
import { applySpend, todayUtcDate } from '../spend.js';

export const meta = {
  id: 'mimo',
  label: '小米 MiMo',
  credKind: 'api-key',
  supportedKinds: ['api-key'],
  defaultOrigin: 'https://api.xiaomimimo.com',
  hosts: ['api.xiaomimimo.com'],
};

/**
 * Read today's spend from MiMo's UTC-daily billing list.
 * Picks the entry matching today's UTC date and the balance currency (falling
 * back to the first entry for today), then reports `original - discount`.
 * @param {string} origin
 * @param {string} key
 * @param {string} currency
 * @param {any} ctx
 */
async function fetchTodaySpend(origin, key, currency, ctx) {
  const today = todayUtcDate();
  const query = `start_date=${today}&end_date=${today}`;
  const { status, json } = await ctx.fetchJson(`${origin}/v1/platform/billing/daily?${query}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${key}` },
    timeoutMs: ctx.timeoutMs,
    maxBytes: ctx.maxBytes,
    signal: ctx.signal,
  });
  if (status >= 400) throw httpErrorFromStatus(status, json?.error?.message || json?.message);

  const list = Array.isArray(json?.data) ? json.data : [];
  const sameDay = list.filter((item) => String(item?.date ?? '').slice(0, 10) === today);
  const picked = sameDay.find((item) => item?.currency === currency) ?? sameDay[0];
  if (!picked) {
    return { amount: 0, source: 'billing/daily (UTC 日)', extra: { todaySpendNote: 'UTC 今日暂无消费记录' } };
  }

  const original = toFiniteNumber(picked.original_amount);
  const discount = toFiniteNumber(picked.discount_amount) ?? 0;
  return {
    amount: original === undefined ? 0 : original - discount,
    source: 'billing/daily (UTC 日)',
    extra: {
      todayOriginalAmount: roundMoney(picked.original_amount),
      todayGiftAmount: roundMoney(picked.gift_amount),
      todayFinalPaidAmount: roundMoney(picked.final_paid_amount),
    },
  };
}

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

  const currency = picked.currency === 'USD' ? 'USD' : 'CNY';
  const result = {
    status: 'ok',
    currency,
    totalBalance,
    cashBalance: roundMoney(picked.cash_balance),
    grantedBalance: roundMoney(picked.gift_balance),
    frozenBalance: roundMoney(picked.frozen_balance),
    creditLimit: roundMoney(picked.credit_available),
    detail,
  };

  try {
    return applySpend(result, await fetchTodaySpend(origin, record.key, currency, ctx));
  } catch (err) {
    return applySpend(result, { error: err });
  }
}
