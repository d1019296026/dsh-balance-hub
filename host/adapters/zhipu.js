import { httpErrorFromStatus } from '../http.js';
import { BalanceError, resolveBaseUrl, roundMoney, safeRawSnippet, toFiniteNumber } from '../result.js';
import { applySpend } from '../spend.js';
import { parseGlmQuota, quotaDetail } from './coding-plan.js';

export const meta = {
  id: 'zhipu',
  label: '智谱 API',
  credKind: 'api-key',
  supportedKinds: ['api-key'],
  defaultOrigin: 'https://open.bigmodel.cn',
  hosts: ['open.bigmodel.cn', 'bigmodel.io', 'api.z.ai'],
};

async function queryCodingPlan(origin, key, ctx) {
  const { status, json } = await ctx.fetchJson(`${origin}/api/monitor/usage/quota/limit`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${key}` },
    timeoutMs: ctx.timeoutMs,
    maxBytes: ctx.maxBytes,
    signal: ctx.signal,
  });
  if (status >= 400) throw httpErrorFromStatus(status, json?.msg || json?.message);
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

async function queryBigmodelGlobal(key, ctx) {
  const { status, json } = await ctx.fetchJson('https://bigmodel.io/v1/usage', {
    method: 'GET',
    headers: { Authorization: `Bearer ${key}` },
    timeoutMs: ctx.timeoutMs,
    maxBytes: ctx.maxBytes,
    signal: ctx.signal,
  });
  if (status >= 400) throw httpErrorFromStatus(status, json?.msg || json?.message);
  const d = json?.data ?? json;
  const total = toFiniteNumber(d?.availableBalance ?? d?.available_balance ?? d?.balance);
  if (total === undefined) {
    throw new BalanceError('parse_error', 'UNEXPECTED_BIGMODEL_IO', `Missing balance field; raw=${safeRawSnippet(json, 600)}`, false);
  }
  return {
    status: 'ok',
    spendMode: 'balance-delta',
    currency: d?.currency === 'CNY' ? 'CNY' : 'USD',
    totalBalance: roundMoney(total),
    detail: { raw: safeRawSnippet(json, 1200) },
  };
}

/**
 * Attach the report's inline `todaySpendAmount` (元) as today's spend.
 * The domestic `query-customer-account-report` response already carries it, so
 * no extra request is issued for this provider.
 * @param {Record<string, any>} result
 * @param {any} d
 * @returns {Record<string, any>}
 */
function applyReportSpend(result, d) {
  const amount = toFiniteNumber(d?.todaySpendAmount);
  if (amount === undefined) {
    // Some accounts/API versions omit todaySpendAmount. Fall back to the
    // registry's same-day balance estimator instead of showing a dead badge.
    return { ...result, spendMode: 'balance-delta' };
  }
  return applySpend(result, {
    amount,
    source: 'todaySpendAmount (实时)',
  });
}

export async function query(record, ctx) {
  const { origin, url } = resolveBaseUrl(record.env?.BALANCE_HUB_BASE_URL, meta.defaultOrigin, meta.hosts);
  const key = record.key.trim();

  if (url.pathname.includes('/api/coding')) {
    return queryCodingPlan(origin, key, ctx);
  }
  if (url.hostname.toLowerCase() === 'bigmodel.io') {
    return queryBigmodelGlobal(key, ctx);
  }

  const endpoint = `${origin}/api/biz/account/query-customer-account-report`;
  let res = await ctx.fetchJson(endpoint, {
    method: 'GET',
    headers: { Authorization: `Bearer ${key}` },
    timeoutMs: ctx.timeoutMs,
    maxBytes: ctx.maxBytes,
    signal: ctx.signal,
  });
  if (res.status === 405) {
    res = await ctx.fetchJson(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxBytes,
      signal: ctx.signal,
    });
  }

  const { status, json } = res;
  if (status >= 400) throw httpErrorFromStatus(status, json?.msg || json?.message);

  if (json?.code === 1000) {
    throw new BalanceError('auth_failed', 'ZHIPU_1000', json?.msg || 'Authentication failed', false);
  }
  if (json?.code !== 200 || json?.success === false) {
    throw new BalanceError('upstream_error', `ZHIPU_${json?.code ?? 'ERR'}`, json?.msg || 'Upstream error', true);
  }

  const d = json?.data;
  const available = toFiniteNumber(d?.availableBalance);
  if (available === undefined) {
    throw new BalanceError('parse_error', 'MISSING_AVAILABLE_BALANCE', `Missing availableBalance; raw=${safeRawSnippet(json, 600)}`, false);
  }

  const detail = {};
  for (const field of ['rechargeAmount', 'giveAmount', 'totalSpendAmount', 'todaySpendAmount', 'creditStatus']) {
    if (d[field] !== undefined && d[field] !== null) detail[field] = d[field];
  }

  const result = {
    status: 'ok',
    currency: url.hostname.toLowerCase() === 'api.z.ai' ? 'USD' : 'CNY',
    totalBalance: roundMoney(available),
    cashBalance: roundMoney(d.balance),
    frozenBalance: roundMoney(d.frozenBalance),
    creditLimit: roundMoney(d.availableCreditBalance),
    detail,
  };
  return applyReportSpend(result, d);
}
