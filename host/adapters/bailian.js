import { BalanceError, resolveBaseUrl, roundMoney } from '../result.js';

export const meta = {
  id: 'bailian',
  label: '阿里百炼',
  credKind: 'grant',
  supportedKinds: ['grant'],
  defaultOrigin: 'https://business.aliyuncs.com',
  hosts: ['business.aliyuncs.com'],
};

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

  return {
    status: 'ok',
    currency: data.Currency === 'USD' ? 'USD' : 'CNY',
    totalBalance,
    cashBalance: roundMoney(data.AvailableCashAmount),
    creditLimit: roundMoney(data.CreditAmount),
    detail,
  };
}
