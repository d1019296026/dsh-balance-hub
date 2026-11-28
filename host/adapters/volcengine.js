import { BalanceError, resolveBaseUrl, roundMoney } from '../result.js';
import { assertVolcResponse } from '../sign/volc.js';

export const meta = {
  id: 'volcengine',
  label: '字节火山 API',
  credKind: 'grant',
  supportedKinds: ['grant'],
  defaultOrigin: 'https://billing.volcengineapi.com',
  hosts: ['billing.volcengineapi.com'],
};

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

  const result = json?.Result;
  const totalBalance = roundMoney(result?.AvailableBalance);
  if (totalBalance === undefined) {
    throw new BalanceError('parse_error', 'MISSING_AVAILABLE_BALANCE', 'Missing Result.AvailableBalance in Volcengine response', false);
  }

  const detail = {};
  if (result.AccountID !== undefined) detail.accountId = String(result.AccountID);
  detail.region = region;

  return {
    status: 'ok',
    currency: 'CNY',
    totalBalance,
    cashBalance: roundMoney(result.CashBalance),
    frozenBalance: roundMoney(result.FreezeAmount),
    creditLimit: roundMoney(result.CreditLimit),
    arrears: roundMoney(result.ArrearsBalance),
    detail,
  };
}
