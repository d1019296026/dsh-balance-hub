import { httpErrorFromStatus } from '../http.js';
import { BalanceError, resolveBaseUrl, safeRawSnippet, toFiniteNumber } from '../result.js';
import { parseEpochMs, percentUsed, quotaDetail } from './coding-plan.js';

export const meta = {
  id: 'stepfun-plan',
  label: '阶跃星辰 Step Plan',
  credKind: 'api-key',
  supportedKinds: ['api-key'],
  defaultOrigin: 'https://api.stepfun.com',
  hosts: ['api.stepfun.com'],
  // Credit-bucket quotas only; StepFun Step Plan has no spend endpoint.
  spendMode: 'none',
};

/** Map a credit bucket to the short label shown in the panel. */
function bucketLabel(bucket) {
  const type = typeof bucket?.type === 'string' ? bucket.type.trim() : '';
  switch (type) {
    case 'subscription':
      return '月池';
    case 'gift':
      return '赠送';
    case 'bonus':
      return '加油包';
    default:
      return type || 'Credit';
  }
}

/**
 * Parse one `quota.credit_buckets` entry into a normalized balance-hub window.
 * `total` and `remaining` arrive as integer strings, so they go through toFiniteNumber.
 */
function parseBucket(bucket) {
  if (!bucket || typeof bucket !== 'object') return undefined;
  const total = toFiniteNumber(bucket.total);
  const remaining = toFiniteNumber(bucket.remaining);
  if (total === undefined && remaining === undefined) return undefined;

  const used = total !== undefined && remaining !== undefined ? Math.max(total - remaining, 0) : undefined;
  const reportedPercent = toFiniteNumber(bucket.used_percent);
  const usedPercent =
    reportedPercent !== undefined
      ? percentUsed(reportedPercent)
      : total !== undefined && total > 0 && used !== undefined
        ? percentUsed((used / total) * 100)
        : undefined;
  const resetAt = parseEpochMs(bucket.resets_at_ms);

  return {
    label: bucketLabel(bucket),
    used: used ?? usedPercent ?? 0,
    total: total ?? 100,
    ...(usedPercent !== undefined ? { usedPercent } : {}),
    ...(resetAt !== undefined ? { resetAt } : {}),
  };
}

export async function query(record, ctx) {
  const { origin } = resolveBaseUrl(record.env?.BALANCE_HUB_BASE_URL, meta.defaultOrigin, meta.hosts);
  const { status, json } = await ctx.fetchJson(`${origin}/step_plan/v1/usage`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${record.key}` },
    timeoutMs: ctx.timeoutMs,
    maxBytes: ctx.maxBytes,
    signal: ctx.signal,
  });

  if (status >= 400) {
    throw httpErrorFromStatus(status, json?.error?.message || json?.message);
  }
  if (!json || typeof json !== 'object') {
    throw new BalanceError(
      'parse_error',
      'UNEXPECTED_STEPFUN_PLAN_SHAPE',
      `Expected a usage object; raw=${safeRawSnippet(json, 600)}`,
      false,
    );
  }
  if (!json.quota || typeof json.quota !== 'object') {
    throw new BalanceError(
      'parse_error',
      'MISSING_QUOTA',
      `Missing quota in Step Plan response; raw=${safeRawSnippet(json, 600)}`,
      false,
    );
  }

  const plan = json.plan && typeof json.plan === 'object' ? json.plan : {};
  const quota = json.quota;
  const expiresAt = parseEpochMs(plan.subscription?.expires_at_ms);
  const observedAt = parseEpochMs(json.observed_at_ms);

  const windows = [];
  if (quota.state === 'known' && Array.isArray(quota.credit_buckets)) {
    for (const bucket of quota.credit_buckets) {
      const win = parseBucket(bucket);
      if (win) windows.push(win); // preserve upstream bucket order
    }
  }

  const detail = quotaDetail(windows, {
    planType: 'Step Plan',
    ...(typeof plan.name === 'string' && plan.name.trim() ? { plan: plan.name.trim() } : {}),
    ...(typeof plan.state === 'string' && plan.state.trim() ? { planState: plan.state.trim() } : {}),
    ...(typeof plan.family === 'string' && plan.family.trim() ? { family: plan.family.trim() } : {}),
    ...(typeof quota.allowed === 'boolean' ? { allowed: quota.allowed } : {}),
    ...(quota.reason !== undefined && quota.reason !== null ? { reason: String(quota.reason) } : {}),
    ...(typeof expiresAt === 'number' ? { expiresAt } : {}),
    ...(typeof observedAt === 'number' ? { observedAt } : {}),
  });

  return {
    status: 'ok',
    currency: 'credits',
    windows,
    detail,
  };
}
