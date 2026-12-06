import { redact, roundMoney } from './result.js';

/**
 * Today's date in UTC as `YYYY-MM-DD`.
 * Used by providers whose billing day boundary is UTC (e.g. MiMo).
 * @returns {string}
 */
export function todayUtcDate() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Today's date in Asia/Shanghai as `YYYY-MM-DD`.
 * Used by providers whose billing day boundary is China Standard Time.
 * @param {Date} [date]
 * @returns {string}
 */
export function todayShanghaiDate(date = new Date()) {
  return date.toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });
}

/**
 * Current billing month in Asia/Shanghai as `YYYY-MM`.
 * @returns {string}
 */
export function shanghaiMonth() {
  return todayShanghaiDate().slice(0, 7);
}

/**
 * Attach an optional "today's spend" figure to a balance result.
 *
 * Spend accounting is strictly additive: it never changes the balance fields,
 * and a failed spend lookup only records a redacted diagnostic so the balance
 * row keeps rendering.
 * @param {Record<string, any>} result Balance result returned by an adapter.
 * @param {{ amount?: number, source: string, extra?: Record<string, any> } | { error: unknown }} spend
 *   Either a resolved spend (amount in the account currency, plus its data
 *   source and any extra detail fields), or a failure wrapper.
 * @returns {Record<string, any>} The same result object, mutated in place.
 */
export function applySpend(result, spend) {
  if (!result.detail || typeof result.detail !== 'object') result.detail = {};

  if (spend && 'error' in spend) {
    result.detail.todaySpendError = redact(spend.error?.message ?? spend.error ?? 'Today spend unavailable');
    return result;
  }

  const amount = roundMoney(spend?.amount);
  if (amount !== undefined) result.todaySpend = amount;
  if (spend?.source) result.detail.todaySpendSource = spend.source;
  if (spend?.extra && typeof spend.extra === 'object') {
    for (const [key, value] of Object.entries(spend.extra)) {
      if (value !== undefined) result.detail[key] = value;
    }
  }
  return result;
}
