import { createHash, createHmac } from 'node:crypto';

const sha256Hex = (input) => createHash('sha256').update(input, 'utf8').digest('hex');
const hmacSha256 = (key, input) => createHmac('sha256', key).update(input, 'utf8').digest();

/**
 * Sign a Tencent Cloud API v3 (TC3-HMAC-SHA256) request.
 * @param {{
 *   secretId: string,
 *   secretKey: string,
 *   service: string,
 *   host: string,
 *   action: string,
 *   version: string,
 *   payload?: string,
 *   region?: string,
 *   timestamp?: number,
 * }} opts
 * @returns {{ headers: Record<string, string>, body: string }}
 */
export function tc3Sign({
  secretId,
  secretKey,
  service,
  host,
  action,
  version,
  payload = '{}',
  region = '',
  timestamp = Math.floor(Date.now() / 1000),
}) {
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10);
  const contentType = 'application/json; charset=utf-8';
  const canonicalHeaders =
    `content-type:${contentType}\nhost:${host}\nx-tc-action:${action.toLowerCase()}\n`;
  const signedHeaders = 'content-type;host;x-tc-action';
  const canonicalRequest = [
    'POST',
    '/',
    '',
    canonicalHeaders,
    signedHeaders,
    sha256Hex(payload),
  ].join('\n');

  const credentialScope = `${date}/${service}/tc3_request`;
  const stringToSign = [
    'TC3-HMAC-SHA256',
    String(timestamp),
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`TC3${secretKey}`, date);
  const kService = hmacSha256(kDate, service);
  const kSigning = hmacSha256(kService, 'tc3_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const headers = {
    'Content-Type': contentType,
    Host: host,
    'X-TC-Action': action,
    'X-TC-Version': version,
    'X-TC-Timestamp': String(timestamp),
    Authorization:
      `TC3-HMAC-SHA256 Credential=${secretId}/${credentialScope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (region) headers['X-TC-Region'] = region;

  return { headers, body: payload };
}
