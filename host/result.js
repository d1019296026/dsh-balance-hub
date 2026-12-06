/** Normalized balance error carrying an explicit status and retryability flag. */
export class BalanceError extends Error {
  /**
   * @param {string} status
   * @param {string} code
   * @param {string} message
   * @param {boolean} [retryable]
   */
  constructor(status, code, message, retryable = false) {
    super(message);
    this.name = 'BalanceError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

/**
 * Redact potential secrets (API keys, AK/SK tokens, Bearer tokens) from text
 * before returning error messages or raw diagnostic snippets.
 * @param {unknown} input
 * @returns {string}
 */
export function redact(input) {
  const text = String(input ?? '');
  return text
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1***')
    .replace(/\b(?:sk|AKLT|AKID|LTAI)[A-Za-z0-9._-]{6,}/g, '***')
    .replace(/\b[A-Za-z0-9._~+/=-]{24,}\b/g, '***');
}

/**
 * Parse a finite number from a numeric or numeric-string field.
 * @param {unknown} value
 * @returns {number | undefined}
 */
export function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '') return undefined;
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(num) ? num : undefined;
}

/**
 * Round a finite monetary amount to two decimal places.
 * @param {unknown} value
 * @returns {number | undefined}
 */
export function roundMoney(value) {
  const num = toFiniteNumber(value);
  if (num === undefined) return undefined;
  return Math.round(num * 100) / 100;
}

/**
 * Resolve and validate an adapter base URL against its allowlist of hostnames.
 * Prevents leaking credentials to untrusted hosts via overridden baseURL values.
 * @param {string | undefined} rawUrl
 * @param {string} defaultOrigin
 * @param {readonly string[]} allowedHosts
 * @returns {{ origin: string, url: URL }}
 */
export function resolveBaseUrl(rawUrl, defaultOrigin, allowedHosts) {
  const candidate = typeof rawUrl === 'string' && rawUrl.trim() ? rawUrl.trim() : defaultOrigin;
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new BalanceError('unsupported', 'INVALID_BASE_URL', 'Invalid base URL', false);
  }
  if (parsed.protocol !== 'https:') {
    throw new BalanceError('unsupported', 'INSECURE_BASE_URL', 'Only HTTPS base URLs are allowed', false);
  }
  if (parsed.username || parsed.password) {
    throw new BalanceError('unsupported', 'INVALID_BASE_URL', 'Base URL must not embed credentials', false);
  }
  const host = parsed.hostname.toLowerCase();
  if (!allowedHosts.includes(host)) {
    throw new BalanceError('unsupported', 'UNTRUSTED_HOST', `Host "${host}" is not in the provider allowlist`, false);
  }
  return {
    origin: parsed.origin,
    url: parsed,
  };
}

/**
 * Truncate and redact an upstream JSON payload for safe diagnostic inspection.
 * @param {unknown} data
 * @param {number} [maxLen]
 * @returns {string}
 */
export function safeRawSnippet(data, maxLen = 1500) {
  try {
    const serialized = redact(JSON.stringify(data));
    return serialized.length > maxLen ? `${serialized.slice(0, maxLen)}…` : serialized;
  } catch {
    return '';
  }
}

/**
 * Summarize provider balance rows into CNY totals and status counts.
 * USD and quota-only ('credits') accounts are excluded from CNY total.
 * @param {Array<Record<string, any>>} rows
 */
export function summarize(rows) {
  let totalCny = 0;
  let okCnyCount = 0;
  let okCount = 0;
  let configuredCount = 0;
  let errorCount = 0;
  let unconfiguredCount = 0;
  let disabledCount = 0;
  let todaySpendCny = 0;
  let todaySpendUsd = 0;
  let todaySpendCount = 0;

  for (const row of rows) {
    if (row.status === 'unsupported') {
      disabledCount += 1;
      continue;
    }
    if (row.status !== 'unconfigured') configuredCount += 1;
    if (row.status === 'ok') {
      okCount += 1;
      if (row.currency === 'CNY' && typeof row.totalBalance === 'number' && Number.isFinite(row.totalBalance)) {
        totalCny += row.totalBalance;
        okCnyCount += 1;
      }
      if (typeof row.todaySpend === 'number' && Number.isFinite(row.todaySpend)) {
        todaySpendCount += 1;
        if (row.currency === 'USD') todaySpendUsd += row.todaySpend;
        else todaySpendCny += row.todaySpend;
      }
    } else if (row.status === 'unconfigured') {
      unconfiguredCount += 1;
    } else {
      errorCount += 1;
    }
  }

  return {
    currency: 'CNY',
    totalBalanceCny: Math.round(totalCny * 100) / 100,
    todaySpendCny: Math.round(todaySpendCny * 100) / 100,
    todaySpendUsd: Math.round(todaySpendUsd * 100) / 100,
    todaySpendCount,
    okCnyCount,
    okCount,
    configuredCount,
    errorCount,
    unconfiguredCount,
    disabledCount,
  };
}
