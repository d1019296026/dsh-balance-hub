import { createHmac, randomUUID } from 'node:crypto';

const percentEncode = (value) =>
  encodeURIComponent(String(value))
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/\+/g, '%20')
    .replace(/%7E/g, '~');

/**
 * Build a signed Aliyun RPC 1.0 (HMAC-SHA1) GET URL.
 * Classic BSS OpenAPI (business.aliyuncs.com, 2017-12-14) universally supports HMAC-SHA1.
 * `extraParams` carries action-specific business parameters (for example
 * QueryAccountBill's BillingCycle / BillingDate); they are merged into the
 * signed query string so the signature covers them.
 * @param {{
 *   accessKey: string,
 *   secretKey: string,
 *   action: string,
 *   version: string,
 *   host?: string,
 *   timestamp?: string,
 *   nonce?: string,
 *   extraParams?: Record<string, string>,
 * }} opts
 * @returns {string}
 */
export function aliyunRpcUrl({
  accessKey,
  secretKey,
  action,
  version,
  host = 'business.aliyuncs.com',
  timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  nonce = randomUUID(),
  extraParams = {},
}) {
  const params = {
    AccessKeyId: accessKey,
    Action: action,
    Format: 'JSON',
    SignatureMethod: 'HMAC-SHA1',
    SignatureNonce: nonce,
    SignatureVersion: '1.0',
    Timestamp: timestamp,
    Version: version,
  };
  for (const [key, value] of Object.entries(extraParams || {})) {
    if (value === undefined || value === null || key in params) continue;
    params[key] = String(value);
  }

  const canonical = Object.keys(params)
    .sort()
    .map((k) => `${percentEncode(k)}=${percentEncode(params[k])}`)
    .join('&');

  const stringToSign = `GET&%2F&${percentEncode(canonical)}`;
  const signature = createHmac('sha1', `${secretKey}&`).update(stringToSign, 'utf8').digest('base64');

  return `https://${host}/?${canonical}&Signature=${percentEncode(signature)}`;
}
