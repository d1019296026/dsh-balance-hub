import { BalanceError, resolveBaseUrl, roundMoney, toFiniteNumber } from '../result.js';
import { applySpend, shanghaiMonth, todayShanghaiDate } from '../spend.js';

export const meta = {
  id: 'bailian',
  label: '阿里百炼',
  credKind: 'grant',
  supportedKinds: ['grant'],
  defaultOrigin: 'https://business.aliyuncs.com',
  hosts: ['business.aliyuncs.com'],
};

const BILL_PAGE_SIZE = 300;
const BILL_MAX_PAGES = 5;

/**
 * Sum today's `PretaxAmount` (应付金额, 元) from Aliyun BSS `QueryAccountBill`.
 * Aliyun publishes daily bill data with roughly a 24h delay, so today's
 * granularity window may legitimately come back empty.
 * @param {{ p: any, host: string, ctx: any }} opts
 */
async function fetchTodaySpend({ p, host, ctx }) {
  const today = todayShanghaiDate();
  let total = 0;
  let totalCount = 0;

  for (let page = 1; page <= BILL_MAX_PAGES; page += 1) {
    const signedUrl = ctx.sign.aliyunRpcUrl({
      accessKey: p.accessKey,
      secretKey: p.secretKey,
      action: 'QueryAccountBill',
      version: '2017-12-14',
      host,
      extraParams: {
        BillingCycle: shanghaiMonth(),
        Granularity: 'DAILY',
        BillingDate: today,
        PageNum: String(page),
        PageSize: String(BILL_PAGE_SIZE),
        IsGroupByProduct: 'false',
      },
    });

    const { status, json } = await ctx.fetchJson(signedUrl, {
      method: 'GET',
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxBytes,
      signal: ctx.signal,
    });

    const code = json?.Code;
    // QueryAccountBill answers with Code:"Success" on success, while
    // QueryAccountBalance answers with Code:"200". Accept both so the
    // bill query is not mistaken for a failure.
    const codeOk = code === 'Success' || code === '200';
    if (status >= 400 || !codeOk || json?.Success !== true) {
      throw new BalanceError('upstream_error', code || `HTTP_${status}`, json?.Message || `Code=${code || status}`, status >= 500);
    }

    const items = json?.Data?.Items?.Item;
    const list = Array.isArray(items) ? items : items ? [items] : [];
    for (const item of list) {
      const amount = toFiniteNumber(item?.PretaxAmount);
      if (amount !== undefined) total += amount;
    }
    totalCount = toFiniteNumber(json?.Data?.TotalCount) ?? list.length;

    if (list.length === 0 || totalCount <= page * BILL_PAGE_SIZE) break;
  }

  return {
    amount: total,
    source: 'QueryAccountBill DAILY (账单延迟约24小时, 今日可能为0)',
    extra: { todayBillCount: totalCount },
  };
}

export async function query(record, ctx) {
  if (record.kind !== 'grant') {
    throw new BalanceError(
      'auth_failed',
      'UNSUPPORTED_CREDENTIAL_KIND',
      '阿里百炼需使用阿里云 AK / SK，请在面板重新保存凭据',
      false,
    );
  }

  const p = record.payload || {};
  const { url } = resolveBaseUrl(p.baseUrl, meta.defaultOrigin, meta.hosts);
  const signedUrl = ctx.sign.aliyunRpcUrl({
    accessKey: p.accessKey,
    secretKey: p.secretKey,
    action: 'QueryAccountBalance',
    version: '2017-12-14',
    host: url.hostname,
  });

  const { status, json } = await ctx.fetchJson(signedUrl, {
    method: 'GET',
    timeoutMs: ctx.timeoutMs,
    maxBytes: ctx.maxBytes,
    signal: ctx.signal,
  });

  const code = json?.Code;
  if (status >= 400 || (code && code !== '200')) {
    const msg = json?.Message || `Code=${code || status}`;
    if (code?.startsWith('InvalidAccessKeyId') || code === 'SignatureDoesNotMatch' || status === 401) {
      throw new BalanceError('auth_failed', code || `HTTP_${status}`, msg, false);
    }
    if (code === 'NoPermission' || code === 'NotAuthorized' || status === 403) {
      throw new BalanceError('forbidden', code || `HTTP_${status}`, msg, false);
    }
    throw new BalanceError('upstream_error', code || `HTTP_${status}`, msg, status >= 500);
  }

  const data = json?.Data;
  const totalBalance = roundMoney(data?.AvailableAmount);
  if (totalBalance === undefined) {
    throw new BalanceError('parse_error', 'MISSING_AVAILABLE_AMOUNT', 'Missing Data.AvailableAmount in Aliyun BSS response', false);
  }

  const detail = {};
  if (data.QuotaLimit !== undefined) detail.quotaLimit = data.QuotaLimit;
  if (data.MybankCreditAmount !== undefined) detail.mybankCreditAmount = data.MybankCreditAmount;

  const result = {
    status: 'ok',
    currency: data.Currency === 'USD' ? 'USD' : 'CNY',
    totalBalance,
    cashBalance: roundMoney(data.AvailableCashAmount),
    creditLimit: roundMoney(data.CreditAmount),
    detail,
  };

  try {
    const spend = await fetchTodaySpend({ p, host: url.hostname, ctx });
    return applySpend(result, spend);
  } catch (err) {
    return applySpend(result, { error: err });
  }
}
