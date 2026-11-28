import { BalanceError, redact } from './result.js';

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
