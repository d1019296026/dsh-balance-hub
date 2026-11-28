import { httpErrorFromStatus } from '../http.js';
import { BalanceError, resolveBaseUrl, roundMoney, toFiniteNumber } from '../result.js';

export const meta = {
  id: 'hunyuan',
  label: '腾讯混元',
  credKind: 'grant',
  supportedKinds: ['grant'],
  defaultOrigin: 'https://billing.tencentcloudapi.com',
  hosts: ['billing.tencentcloudapi.com'],
};

const toYuan = (fen) => {
  const num = toFiniteNumber(fen);
  return num === undefined ? undefined : roundMoney(num / 100);
};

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

  return {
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
}
