import { resolveBaseUrl } from '../result.js';
import { assertVolcResponse } from '../sign/volc.js';
import { parseVolcCodingQuota, quotaDetail } from './coding-plan.js';

export const meta = {
  id: 'volcengine-coding',
  label: '字节火山 Coding Plan',
  credKind: 'grant',
  supportedKinds: ['grant'],
  defaultOrigin: 'https://open.volcengineapi.com',
  hosts: ['open.volcengineapi.com'],
};

export async function query(record, ctx) {
  const p = record.payload || {};
  const { url } = resolveBaseUrl(p.baseUrl, meta.defaultOrigin, meta.hosts);
  const region = typeof p.region === 'string' && p.region.trim() ? p.region.trim() : 'cn-beijing';
  const signed = ctx.sign.volcSign({
    accessKey: p.accessKey,
    secretKey: p.secretKey,
    service: 'ark',
    region,
    host: url.hostname,
    action: 'GetCodingPlanUsage',
    version: '2024-01-01',
    payload: '{}',
  });

  const { status, json } = await ctx.fetchJson(signed.url, {
    method: 'POST',
    headers: signed.headers,
    body: signed.body,
    timeoutMs: ctx.timeoutMs,
    maxBytes: ctx.maxBytes,
    signal: ctx.signal,
  });

  assertVolcResponse(status, json);

  const { windows, statusText, updatedAt } = parseVolcCodingQuota(json);
  const extra = {
    region,
    ...(statusText ? { status: statusText } : {}),
    ...(updatedAt ? { updatedAt: new Date(updatedAt).toLocaleString() } : {}),
    ...(windows.length === 0 ? { subscribed: 'false' } : {}),
  };

  return {
    status: 'ok',
    currency: 'credits',
    windows,
    detail: quotaDetail(windows, extra),
  };
}
