import { httpErrorFromStatus } from '../http.js';
import { BalanceError, resolveBaseUrl, roundMoney, safeRawSnippet, toFiniteNumber } from '../result.js';

export const meta = {
  id: 'stepfun',
  label: '阶跃星辰 API',
  credKind: 'api-key',
  supportedKinds: ['api-key'],
  defaultOrigin: 'https://api.stepfun.com',
  hosts: ['api.stepfun.com'],
  // StepFun exposes no daily-spend endpoint; spend is derived from balance deltas.
  spendMode: 'balance-delta',
};

export async function query(record, ctx) {
  const { origin } = resolveBaseUrl(record.env?.BALANCE_HUB_BASE_URL, meta.defaultOrigin, meta.hosts);
  const { status, json } = await ctx.fetchJson(`${origin}/v1/accounts`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${record.key}` },
    timeoutMs: ctx.timeoutMs,
    maxBytes: ctx.maxBytes,
    signal: ctx.signal,
  });

  if (status >= 400) {
    throw httpErrorFromStatus(status, json?.error?.message || json?.message);
  }
  if (!json || typeof json !== 'object') {
    throw new BalanceError(
      'parse_error',
      'UNEXPECTED_STEPFUN_SHAPE',
      `Expected an account object; raw=${safeRawSnippet(json, 600)}`,
      false,
    );
  }
  if (json.object !== 'account') {
    throw new BalanceError(
      'parse_error',
      'UNEXPECTED_STEPFUN_OBJECT',
      `Expected object=account (got ${String(json.object)}); raw=${safeRawSnippet(json, 600)}`,
      false,
    );
  }

  const balance = toFiniteNumber(json.balance);
  if (balance === undefined) {
    throw new BalanceError(
      'parse_error',
      'MISSING_BALANCE',
      `Missing balance in StepFun response; raw=${safeRawSnippet(json, 600)}`,
      false,
    );
  }

  // total_cash_balance / total_voucher_balance are lifetime cumulative amounts,
  // not current cash/grant balances, so they stay in detail only.
  const detail = {};
  if (json.type !== undefined && json.type !== null) detail.accountType = String(json.type);
  const totalCash = roundMoney(json.total_cash_balance);
  if (totalCash !== undefined) detail.totalCashBalance = totalCash;
  const totalVoucher = roundMoney(json.total_voucher_balance);
  if (totalVoucher !== undefined) detail.totalVoucherBalance = totalVoucher;

  return {
    status: 'ok',
    currency: 'CNY',
    totalBalance: roundMoney(balance),
    detail,
  };
}
