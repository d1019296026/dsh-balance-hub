import { httpErrorFromStatus } from '../http.js';
import { BalanceError, resolveBaseUrl, roundMoney, toFiniteNumber } from '../result.js';
import { applySpend, todayShanghaiDate } from '../spend.js';

export const meta = {
  id: 'hunyuan',
  label: '腾讯混元',
  credKind: 'grant',
  supportedKinds: ['grant'],
  defaultOrigin: 'https://billing.tencentcloudapi.com',
  hosts: ['billing.tencentcloudapi.com'],
};

const COST_PAGE_LIMIT = 100;
const COST_MAX_PAGES = 5;

const toYuan = (fen) => {
  const num = toFiniteNumber(fen);
  return num === undefined ? undefined : roundMoney(num / 100);
};

/**
 * Sum today's `RealCost` (折后价, 元) from Tencent Billing `DescribeCostDetail`.
 * Costs are already reported in yuan; `Total` drives pagination when the day
 * exceeds one page of details.
 * @param {{ p: any, origin: string, host: string, ctx: any }} opts
 */
async function fetchTodaySpend({ p, origin, host, ctx }) {
  const today = todayShanghaiDate();
  let total = 0;
  let billCount = 0;

  for (let page = 0; page < COST_MAX_PAGES; page += 1) {
    const payload = JSON.stringify({
      BeginTime: `${today} 00:00:00`,
      EndTime: `${today} 23:59:59`,
      Limit: COST_PAGE_LIMIT,
      Offset: page * COST_PAGE_LIMIT,
      NeedRecordNum: 1,
    });
    const signed = ctx.sign.tc3Sign({
      secretId: p.accessKey,
      secretKey: p.secretKey,
      service: 'billing',
      host,
      action: 'DescribeCostDetail',
      version: '2018-07-09',
      payload,
    });
    const { status, json } = await ctx.fetchJson(`${origin}/`, {
      method: 'POST',
      headers: signed.headers,
      body: signed.body,
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxBytes,
      signal: ctx.signal,
    });
    if (status >= 400) {
      throw httpErrorFromStatus(status, json?.Response?.Error?.Message || json?.message);
    }

    const resp = json?.Response;
    if (resp?.Error) {
      throw new BalanceError('upstream_error', String(resp.Error.Code || 'TENCENT_COST_ERROR'), String(resp.Error.Message || 'Cost detail failed'), true);
    }

    const details = Array.isArray(resp?.DetailSet) ? resp.DetailSet : [];
    for (const entry of details) {
      const components = Array.isArray(entry?.ComponentSet) ? entry.ComponentSet : [];
      for (const component of components) {
        const cost = toFiniteNumber(component?.RealCost);
        if (cost !== undefined) total += cost;
      }
    }
    billCount = toFiniteNumber(resp?.Total) ?? details.length;

    if (details.length === 0 || billCount <= (page + 1) * COST_PAGE_LIMIT) break;
  }

  return {
    amount: total,
    source: 'DescribeCostDetail (消耗明细, 小时级延迟)',
    extra: { todayBillCount: billCount },
  };
}

export async function query(record, ctx) {
  const p = record.payload || {};
  const { origin, url } = resolveBaseUrl(p.baseUrl, meta.defaultOrigin, meta.hosts);
  const signed = ctx.sign.tc3Sign({
    secretId: p.accessKey,
    secretKey: p.secretKey,
    service: 'billing',
    host: url.hostname,
    action: 'DescribeAccountBalance',
    version: '2018-07-09',
    payload: '{"TempCredit":true}',
  });

  const { status, json } = await ctx.fetchJson(`${origin}/`, {
    method: 'POST',
    headers: signed.headers,
    body: signed.body,
    timeoutMs: ctx.timeoutMs,
    maxBytes: ctx.maxBytes,
    signal: ctx.signal,
  });

  if (status >= 400) {
    throw httpErrorFromStatus(status, json?.Response?.Error?.Message || json?.message);
  }

  const resp = json?.Response;
  if (resp?.Error) {
    const code = String(resp.Error.Code || 'TENCENT_ERROR');
    const msg = String(resp.Error.Message || code);
    if (code.startsWith('AuthFailure.')) {
      throw new BalanceError('auth_failed', code, msg, false);
    }
    if (code === 'UnauthorizedOperation.CamNoAuth') {
      throw new BalanceError('forbidden', code, msg, false);
    }
    throw new BalanceError('upstream_error', code, msg, true);
  }

  const totalBalance = toYuan(resp?.RealBalance ?? resp?.Balance);
  if (totalBalance === undefined) {
    throw new BalanceError('parse_error', 'MISSING_BALANCE', 'Missing RealBalance/Balance in Tencent Billing response', false);
  }

  const detail = {};
  if (resp.Uin !== undefined) detail.uin = resp.Uin;
  if (resp.TempCredit !== undefined) detail.tempCreditYuan = toYuan(resp.TempCredit) ?? 0;

  const result = {
    status: 'ok',
    currency: 'CNY',
    totalBalance,
    cashBalance: toYuan(resp.CashAccountBalance),
    grantedBalance: toYuan(resp.PresentAccountBalance),
    frozenBalance: toYuan(resp.FreezeAmount),
    arrears: toYuan(resp.OweAmount),
    creditLimit: toYuan(resp.CreditAmount),
    detail,
  };

  try {
    const spend = await fetchTodaySpend({ p, origin, host: url.hostname, ctx });
    return applySpend(result, spend);
  } catch (err) {
    return applySpend(result, { error: err });
  }
}
