import { httpErrorFromStatus } from '../http.js';
import { BalanceError, resolveBaseUrl, roundMoney, safeRawSnippet, toFiniteNumber } from '../result.js';
import { parseMiniMaxQuota, quotaDetail } from './coding-plan.js';

export const meta = {
  id: 'minimax',
  label: 'MiniMax API',
  credKind: 'api-key',
  supportedKinds: ['api-key'],
  defaultOrigin: 'https://api.minimaxi.com',
  hosts: ['api.minimaxi.com', 'www.minimaxi.com', 'api.minimax.io'],
  spendMode: 'balance-delta',
};

function checkBaseResp(json) {
  const code = json?.base_resp?.status_code;
  if (code === undefined || code === 0) return;
  const msg = json?.base_resp?.status_msg || `status_code=${code}`;
  if (code === 1004 || code === 2049) {
    throw new BalanceError('auth_failed', `MINIMAX_${code}`, msg, false);
  }
  throw new BalanceError('upstream_error', `MINIMAX_${code}`, msg, true);
}

function pickFirstFinite(candidates) {
  for (const [label, raw] of candidates) {
    const val = toFiniteNumber(raw);
    if (val !== undefined) return { label, val };
  }
  return undefined;
}

export async function query(record, ctx) {
  const { origin, url } = resolveBaseUrl(record.env?.BALANCE_HUB_BASE_URL, meta.defaultOrigin, meta.hosts);
  const key = record.key.trim();
  const isTokenPlan = key.startsWith('sk-cp-');
  const currency = url.hostname.toLowerCase().endsWith('.io') ? 'USD' : 'CNY';

  if (isTokenPlan) {
    const { status, json } = await ctx.fetchJson(`${origin}/v1/token_plan/remains`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${key}` },
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxBytes,
      signal: ctx.signal,
    });
    if (status >= 400) throw httpErrorFromStatus(status, json?.base_resp?.status_msg || json?.message);
    checkBaseResp(json);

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

  const { status, json } = await ctx.fetchJson(`${origin}/account/query_balance`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${key}` },
    timeoutMs: ctx.timeoutMs,
    maxBytes: ctx.maxBytes,
    signal: ctx.signal,
  });
  if (status >= 400) throw httpErrorFromStatus(status, json?.base_resp?.status_msg || json?.message);
  checkBaseResp(json);

  const pickedTotal = pickFirstFinite([
    ['available_amount', json?.available_amount],
    ['available_balance', json?.available_balance],
    ['total_balance', json?.total_balance],
    ['balance', json?.balance],
    ['data.available_amount', json?.data?.available_amount],
    ['data.available_balance', json?.data?.available_balance],
    ['data.total_balance', json?.data?.total_balance],
  ]);

  if (!pickedTotal) {
    throw new BalanceError(
      'parse_error',
      'UNEXPECTED_MINIMAX_SHAPE',
      `Missing balance field; raw=${safeRawSnippet(json, 600)}`,
      false,
    );
  }

  const cashVal = pickFirstFinite([
    ['cash_balance', json?.cash_balance],
    ['cash_amount', json?.cash_amount],
    ['data.cash_balance', json?.data?.cash_balance],
  ]);
  const voucherVal = pickFirstFinite([
    ['voucher_balance', json?.voucher_balance],
    ['gift_balance', json?.gift_balance],
    ['data.voucher_balance', json?.data?.voucher_balance],
  ]);

  return {
    status: 'ok',
    currency,
    totalBalance: roundMoney(pickedTotal.val),
    cashBalance: cashVal ? roundMoney(cashVal.val) : undefined,
    grantedBalance: voucherVal ? roundMoney(voucherVal.val) : undefined,
    detail: {
      matchedField: pickedTotal.label,
      raw: safeRawSnippet(json, 1200),
    },
  };
}
