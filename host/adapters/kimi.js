import { httpErrorFromStatus } from '../http.js';
import { BalanceError, resolveBaseUrl, roundMoney, toFiniteNumber } from '../result.js';

export const meta = {
  id: 'kimi',
  label: 'Kimi API',
  credKind: 'api-key',
  supportedKinds: ['api-key'],
  defaultOrigin: 'https://api.moonshot.cn',
  hosts: ['api.moonshot.cn', 'api.moonshot.ai'],
  spendMode: 'balance-delta',
};

export async function query(record, ctx) {
  const { origin, url } = resolveBaseUrl(record.env?.BALANCE_HUB_BASE_URL, meta.defaultOrigin, meta.hosts);
  const { status, json } = await ctx.fetchJson(`${origin}/v1/users/me/balance`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${record.key}` },
    timeoutMs: ctx.timeoutMs,
    maxBytes: ctx.maxBytes,
    signal: ctx.signal,
  });

  if (status >= 400) {
    throw httpErrorFromStatus(status, json?.error?.message || json?.scode || json?.message);
  }

  if (json?.code !== 0) {
    throw new BalanceError(
      'auth_failed',
      `KIMI_${json?.code ?? 'ERR'}`,
      `Kimi auth/business error (code=${json?.code})`,
      false,
    );
  }

  const data = json?.data;
  const available = toFiniteNumber(data?.available_balance);
  const voucher = toFiniteNumber(data?.voucher_balance);
  const cash = toFiniteNumber(data?.cash_balance);
  if (available === undefined || voucher === undefined || cash === undefined) {
    throw new BalanceError('parse_error', 'MISSING_FIELDS', 'Missing balance fields in Kimi response', false);
  }

  const currency = url.hostname.toLowerCase().endsWith('.ai') ? 'USD' : 'CNY';
  return {
    status: 'ok',
    currency,
    totalBalance: roundMoney(available),
    cashBalance: roundMoney(cash),
    grantedBalance: roundMoney(voucher),
    detail: {
      scode: json.scode ?? 0,
      host: url.hostname,
    },
  };
}
