import { createHash, createHmac } from 'node:crypto';
import { httpErrorFromStatus } from '../http.js';
import { BalanceError } from '../result.js';

const sha256Hex = (input) => createHash('sha256').update(input, 'utf8').digest('hex');
const hmacSha256 = (key, input) => createHmac('sha256', key).update(input, 'utf8').digest();

/**
 * Validate a Volcengine OpenAPI response envelope and throw typed BalanceErrors on failure.
 * Shared by billing (QueryBalanceAcct) and ark (GetCodingPlanUsage) adapters.
 * @param {number} status
 * @param {any} json
 */
export function assertVolcResponse(status, json) {
  const errObj = json?.ResponseMetadata?.Error;
  if (errObj) {
    const code = String(errObj.Code || errObj.CodeN || 'VOLC_ERROR');
    const msg = String(errObj.Message || code);
    if (code === 'InvalidAuthorization' || code === 'SignatureDoesNotMatch' || code === 'InvalidAccessKey') {
      throw new BalanceError('auth_failed', code, msg, false);
    }
    if (code === 'AccessDenied' || code === 'NoPermission') {
      throw new BalanceError('forbidden', code, msg, false);
    }
    throw new BalanceError('upstream_error', code, msg, true);
  }
  if (status >= 400) {
    throw httpErrorFromStatus(status, json?.message);
  }
}

/**
 * Derive Volcengine HMAC-SHA256 intermediate and final signing keys.
 * Verified against Volcengine official signature test vectors:
 * secretKey is passed verbatim as UTF-8 bytes (not base64-decoded), and each
 * HMAC step feeds raw Buffer digest bytes into the next step.
 * @param {{ secretKey: string, date: string, region?: string, service?: string }} opts
 */
export function deriveVolcSigningKey({
  secretKey,
  date,
  region = 'cn-beijing',
  service = 'billing',
}) {
  const kDate = hmacSha256(secretKey, date);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'request');
  return { kDate, kRegion, kService, kSigning };
}

/**
 * Sign a Volcengine OpenAPI POST request using HMAC-SHA256.
 * @param {{
 *   accessKey: string,
 *   secretKey: string,
 *   service?: string,
 *   region?: string,
 *   host: string,
 *   action: string,
 *   version: string,
 *   payload?: string,
 *   now?: Date,
 * }} opts
 * @returns {{ url: string, headers: Record<string, string>, body: string }}
 */
export function volcSign({
  accessKey,
  secretKey,
  service = 'billing',
  region = 'cn-beijing',
  host,
  action,
  version,
  payload = '{}',
  now = new Date(),
}) {
  const xDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const date = xDate.slice(0, 8);
  const bodyHash = sha256Hex(payload);
  const queryParams = [
    ['Action', action],
    ['Version', version],
  ].sort(([a], [b]) => a.localeCompare(b));
  const canonicalQuery = queryParams
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  const canonicalHeaders =
    `content-type:application/json\nhost:${host}\nx-content-sha256:${bodyHash}\nx-date:${xDate}\n`;
  const signedHeaders = 'content-type;host;x-content-sha256;x-date';
  const canonicalRequest = [
    'POST',
    '/',
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    bodyHash,
  ].join('\n');

  const credentialScope = `${date}/${region}/${service}/request`;
  const stringToSign = [
    'HMAC-SHA256',
    xDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const { kSigning } = deriveVolcSigningKey({ secretKey, date, region, service });
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  return {
    url: `https://${host}/?${canonicalQuery}`,
    body: payload,
    headers: {
      'Content-Type': 'application/json',
      Host: host,
      'X-Date': xDate,
      'X-Content-Sha256': bodyHash,
      Authorization:
        `HMAC-SHA256 Credential=${accessKey}/${credentialScope}, ` +
        `SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}
