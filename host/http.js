import { BalanceError, redact } from './result.js';

/** OpenSSL verification failures that mean "a root CA is not trusted here". */
const TLS_TRUST_ERROR_CODES = Object.freeze([
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

/**
 * Detect a TLS trust failure and name the OpenSSL code behind it.
 * Node's fetch reports these through `err.cause.code`, not `err.code`.
 * @param {any} err
 * @returns {string | undefined}
 */
function tlsTrustErrorCode(err) {
  const candidates = [
    err?.cause?.code,
    err?.code,
    err?.cause?.cause?.code,
    err?.cause?.message,
    err?.message,
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    for (const code of TLS_TRUST_ERROR_CODES) {
      if (candidate.includes(code)) return code;
    }
  }
  return undefined;
}

/**
 * Explain a TLS trust failure with the fix that actually works for these hosts.
 * @param {string} code
 * @param {string} rawUrl
 * @returns {string}
 */
function tlsTrustHint(code, rawUrl) {
  let host = String(rawUrl);
  try {
    host = new URL(rawUrl).host;
  } catch {
    // Keep the raw string when it is not a parseable URL.
  }
  return (
    `${host} 的 TLS 证书链不被 Node 信任（${code}）：通常是杀毒软件或代理的 HTTPS 扫描（中间人拦截）造成的。` +
    '解决方法：把该根证书导出为 PEM 文件，设置环境变量 NODE_EXTRA_CA_CERTS 指向它后重启 DSH；' +
    '或在安全软件中对该域名关闭「加密连接扫描」/加入排除项。'
  );
}

/**
 * Read a Fetch response body up to maxBytes, aborting if the payload exceeds the cap.
 * @param {Response} res
 * @param {number} maxBytes
 * @returns {Promise<string>}
 */
async function readBoundedText(res, maxBytes) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel('RESPONSE_TOO_LARGE').catch(() => {});
        throw new BalanceError('upstream_error', 'RESPONSE_TOO_LARGE', `Response exceeded ${maxBytes} bytes`, false);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(merged);
}

/**
 * Map an HTTP status code to a normalized BalanceError.
 * @param {number} status
 * @param {string} [message]
 * @returns {BalanceError}
 */
export function httpErrorFromStatus(status, message) {
  const safeMsg = redact(message || `HTTP ${status}`);
  if (status === 401) return new BalanceError('auth_failed', `HTTP_${status}`, safeMsg, false);
  if (status === 403) return new BalanceError('forbidden', `HTTP_${status}`, safeMsg, false);
  if (status === 429) return new BalanceError('rate_limited', 'HTTP_429', safeMsg, true);
  if (status >= 500) return new BalanceError('upstream_error', `HTTP_${status}`, safeMsg, true);
  return new BalanceError('upstream_error', `HTTP_${status}`, safeMsg, false);
}

/**
 * Perform a bounded HTTPS JSON request without following redirects.
 * @param {string} url
 * @param {{
 *   method?: string,
 *   headers?: Record<string, string>,
 *   body?: string,
 *   timeoutMs?: number,
 *   maxBytes?: number,
 *   signal?: AbortSignal,
 * }} [options]
 * @returns {Promise<{ status: number, json: any }>}
 */
export async function fetchJson(url, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    timeoutMs = 15_000,
    maxBytes = 262_144,
    signal,
  } = options;

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  let res;
  try {
    res = await fetch(url, {
      method,
      headers: {
        Accept: 'application/json',
        'Accept-Encoding': 'identity',
        ...headers,
      },
      body,
      signal: combinedSignal,
      redirect: 'manual',
    });
  } catch (err) {
    if (err instanceof BalanceError) throw err;
    if (signal?.aborted) {
      throw new BalanceError('timeout', 'ABORTED', 'Request aborted', true);
    }
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError' || timeoutSignal.aborted) {
      throw new BalanceError('timeout', 'TIMEOUT', `Request timed out after ${timeoutMs}ms`, true);
    }
    const tlsCode = tlsTrustErrorCode(err);
    if (tlsCode !== undefined) {
      throw new BalanceError('network_error', 'TLS_CERT_UNTRUSTED', tlsTrustHint(tlsCode, url), false);
    }
    throw new BalanceError('network_error', 'NETWORK_ERROR', redact(err?.message || 'Network request failed'), true);
  }

  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel().catch(() => {});
    throw new BalanceError('upstream_error', 'REDIRECT_REFUSED', `Unexpected redirect HTTP ${res.status}`, false);
  }

  let text;
  try {
    text = await readBoundedText(res, maxBytes);
  } catch (err) {
    if (err instanceof BalanceError) throw err;
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw new BalanceError('timeout', 'TIMEOUT', `Response read timed out`, true);
    }
    throw new BalanceError('network_error', 'READ_ERROR', redact(err?.message || 'Failed to read response'), true);
  }

  let json = null;
  if (text.trim().length > 0) {
    try {
      json = JSON.parse(text);
    } catch {
      if (res.status >= 400) {
        throw httpErrorFromStatus(res.status, text.slice(0, 200));
      }
      throw new BalanceError('parse_error', 'INVALID_JSON', 'Response body is not valid JSON', false);
    }
  } else if (res.status >= 400) {
    throw httpErrorFromStatus(res.status, `HTTP ${res.status}`);
  } else {
    throw new BalanceError('parse_error', 'EMPTY_BODY', 'Response body is empty', false);
  }

  return { status: res.status, json };
}
