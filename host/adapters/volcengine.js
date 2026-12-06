import { BalanceError, resolveBaseUrl, roundMoney, toFiniteNumber } from '../result.js';
import { applySpend, shanghaiMonth, todayShanghaiDate } from '../spend.js';
import { assertVolcResponse } from '../sign/volc.js';

export const meta = {
  id: 'volcengine',
  label: '字节火山 API',
  credKind: 'grant',
  supportedKinds: ['grant'],
  defaultOrigin: 'https://billing.volcengineapi.com',
  hosts: ['billing.volcengineapi.com'],
};

const BILL_PAGE_LIMIT = 300;
const BILL_MAX_PAGES = 10;

/**
 * Sum today's bill detail lines from Volcengine Billing `ListBill`.
 * The bill list is monthly and may lag by hours, so only entries whose
 * `ExpenseBeginTime` falls on today's Shanghai date are counted.
 * @param {{ p: any, host: string, region: string, ctx: any }} opts
 */
async function fetchTodaySpend({ p, host, region, ctx }) {
  const today = todayShanghaiDate();
  const billPeriod = shanghaiMonth();
  const entries = [];

  for (let page = 0; page < BILL_MAX_PAGES; page += 1) {
    const payload = JSON.stringify({
      BillPeriod: billPeriod,
      Limit: BILL_PAGE_LIMIT,
      Offset: page * BILL_PAGE_LIMIT,
      IgnoreZero: 1,
      NeedRecordNum: 0,
      BillCategoryParent: ['consume'],
      BillingMode: ['2'],
    });
    const signed = ctx.sign.volcSign({
      accessKey: p.accessKey,
      secretKey: p.secretKey,
      service: 'billing',
      region,
      host,
      action: 'ListBill',
      version: '2022-01-01',
      payload,
    });
    const { status, json } = await ctx.fetchJson(signed.url, {
      method: 'POST',
      headers: signed.headers,
      body: signed.body,
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxBytes,
      signal: ctx.signal,
    });
    assertVolcResponse(status, json);

    const list = Array.isArray(json?.Result?.List) ? json.Result.List : [];
    entries.push(...list);
    if (list.length !== BILL_PAGE_LIMIT) break;
  }

  const todays = entries.filter((entry) => String(entry?.ExpenseBeginTime ?? '').startsWith(today));
  let total = 0;
  for (const entry of todays) {
    const amount = toFiniteNumber(entry?.PretaxPayableAmount ?? entry?.PayableAmount);
    if (amount !== undefined) total += amount;
  }

  return {
    amount: total,
    source: 'ListBill (账单可能有小时级延迟)',
    extra: { todayBillCount: todays.length },
  };
}

export async function query(record, ctx) {
  const p = record.payload || {};
  const { url } = resolveBaseUrl(p.baseUrl, meta.defaultOrigin, meta.hosts);
  const region = typeof p.region === 'string' && p.region.trim() ? p.region.trim() : 'cn-beijing';
  const signed = ctx.sign.volcSign({
    accessKey: p.accessKey,
    secretKey: p.secretKey,
    service: 'billing',
    region,
    host: url.hostname,
    action: 'QueryBalanceAcct',
    version: '2022-01-01',
    payload: '{}',
  });

  const { status, json } = await ctx.fetchJson(signed.url, {
    method: 'POST',
    headers: signed.headers,
    body: signed.body,
    timeoutMs: ctx.timeoutMs,
    maxBytes: ctx.maxBytes,
    signal: ctx.signal,
  });

  assertVolcResponse(status, json);

  const acct = json?.Result;
  const totalBalance = roundMoney(acct?.AvailableBalance);
  if (totalBalance === undefined) {
    throw new BalanceError('parse_error', 'MISSING_AVAILABLE_BALANCE', 'Missing Result.AvailableBalance in Volcengine response', false);
  }

  const detail = {};
  if (acct.AccountID !== undefined) detail.accountId = String(acct.AccountID);
  detail.region = region;

  const result = {
    status: 'ok',
    currency: 'CNY',
    totalBalance,
    cashBalance: roundMoney(acct.CashBalance),
    frozenBalance: roundMoney(acct.FreezeAmount),
    creditLimit: roundMoney(acct.CreditLimit),
    arrears: roundMoney(acct.ArrearsBalance),
    detail,
  };

  try {
    const spend = await fetchTodaySpend({ p, host: url.hostname, region, ctx });
    return applySpend(result, spend);
  } catch (err) {
    return applySpend(result, { error: err });
  }
}
