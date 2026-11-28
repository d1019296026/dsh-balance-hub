import { safeRawSnippet, toFiniteNumber } from '../result.js';
import { BalanceError } from '../result.js';

const MIN_EPOCH_MS = 0xe8d4a51000;

export function percentUsed(value) {
  return Math.min(Math.max(Math.round(value * 100) / 100, 0), 100);
}

export function parseEpochMs(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= MIN_EPOCH_MS ? value : undefined;
  if (typeof value === 'string' && value.trim()) {
    const num = Number(value.trim());
    if (Number.isFinite(num) && num >= MIN_EPOCH_MS) return num;
    const parsed = Date.parse(value.trim());
    return Number.isFinite(parsed) && parsed >= MIN_EPOCH_MS ? parsed : undefined;
  }
  return undefined;
}

/**
 * Parse GLM / Zhipu Coding Plan (/api/monitor/usage/quota/limit) response.
 * Mirrors Token Monitor's parseGlmQuota contract.
 */
export function parseGlmQuota(raw) {
  const data = raw?.data && typeof raw.data === 'object' ? raw.data : undefined;
  const limits = Array.isArray(data?.limits) ? data.limits : null;
  if (!limits) {
    throw new BalanceError('parse_error', 'MISSING_LIMITS', `Missing data.limits; raw=${safeRawSnippet(raw, 600)}`, false);
  }

  const unitLabels = { 3: '5h', 6: '7d', 5: '30d' };
  const unitOrder = { 3: 0, 6: 1, 5: 2 };
  const picked = new Map();

  for (const item of limits) {
    if (!item || typeof item !== 'object') continue;
    const unit = toFiniteNumber(item.unit);
    if (unit === undefined) continue;
    const share = toFiniteNumber(item.percentage);
    const resetAt = parseEpochMs(item.nextResetTime);
    const used = toFiniteNumber(item.currentValue);
    const total = toFiniteNumber(item.usage);
    if (share === undefined && resetAt === undefined && used === undefined && total === undefined) continue;

    const label = unitLabels[unit] ?? `${item.number ?? ''}w`;
    const usedPercent =
      share === undefined && total !== undefined && total > 0 && used !== undefined
        ? percentUsed((used / total) * 100)
        : share === undefined
          ? undefined
          : percentUsed(share);

    const win = {
      label,
      used: used ?? usedPercent ?? 0,
      total: total ?? 100,
      ...(usedPercent !== undefined ? { usedPercent } : {}),
      ...(resetAt !== undefined ? { resetAt } : {}),
    };

    const existing = picked.get(unit);
    if (!existing || ((existing.total === 100 && existing.used === existing.usedPercent) && total !== undefined)) {
      picked.set(unit, win);
    }
  }

  const windows = [...picked.entries()]
    .sort(([a], [b]) => (unitOrder[a] ?? 9) - (unitOrder[b] ?? 9))
    .map(([, win]) => win);

  if (windows.length === 0) {
    throw new BalanceError('parse_error', 'NO_QUOTA_WINDOWS', `No usable quota windows; raw=${safeRawSnippet(raw, 600)}`, false);
  }

  const plan = typeof data?.level === 'string' && data.level.trim() ? data.level.trim() : undefined;
  return { windows, plan };
}

function buildKimiWindow(detail, label) {
  if (!detail || typeof detail !== 'object') return undefined;
  const total = toFiniteNumber(detail.limit);
  const remaining = toFiniteNumber(detail.remaining);
  const used =
    toFiniteNumber(detail.used) ??
    (total !== undefined && remaining !== undefined ? Math.max(total - remaining, 0) : undefined);
  const resetAt = parseEpochMs(detail.resetTime);
  if (total === undefined && used === undefined && resetAt === undefined) return undefined;
  const usedPercent =
    total !== undefined && total > 0 && used !== undefined ? percentUsed((used / total) * 100) : undefined;
  return {
    label,
    used: used ?? 0,
    total: total ?? 100,
    ...(usedPercent !== undefined ? { usedPercent } : {}),
    ...(resetAt !== undefined ? { resetAt } : {}),
  };
}

/**
 * Parse Kimi Coding Plan (/coding/v1/usages) response.
 */
export function parseKimiQuota(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new BalanceError('parse_error', 'INVALID_KIMI_QUOTA', 'Empty Kimi Coding response', false);
  }
  const windows = [];
  if (Array.isArray(raw.limits)) {
    for (const item of raw.limits) {
      const w = item?.window;
      if (!w || w.timeUnit !== 'TIME_UNIT_MINUTE' || toFiniteNumber(w.duration) !== 300) continue;
      const win5h = buildKimiWindow(item.detail, '5h');
      if (win5h) windows.push(win5h);
    }
  }
  const week = buildKimiWindow(raw.usage, '7d');
  if (week) windows.push(week);

  if (windows.length === 0) {
    throw new BalanceError('parse_error', 'NO_QUOTA_WINDOWS', `No Kimi Coding windows; raw=${safeRawSnippet(raw, 600)}`, false);
  }

  const level = raw?.user?.membership?.level;
  const plan = typeof level === 'string' && level.trim() ? level.trim() : undefined;
  return { windows, plan };
}

function pickMiniMaxWindow(entries, label, fields, nowMs) {
  let best;
  for (const entry of entries) {
    if (toFiniteNumber(entry[fields.status]) === 3) continue;
    const total = toFiniteNumber(entry[fields.total]);
    const used = toFiniteNumber(entry[fields.used]);
    const reportedRemainingPct = toFiniteNumber(entry[fields.reportedPercent]);
    const usedPercent =
      reportedRemainingPct !== undefined
        ? percentUsed(100 - reportedRemainingPct)
        : total !== undefined && total > 0 && used !== undefined
          ? percentUsed((used / total) * 100)
          : undefined;
    const remainingMs = fields.remainingMs ? toFiniteNumber(entry[fields.remainingMs]) : undefined;
    const resetAt =
      parseEpochMs(entry[fields.resetAt]) ??
      (remainingMs !== undefined && remainingMs > 0 ? nowMs + remainingMs : undefined);

    if (usedPercent === undefined && resetAt === undefined) continue;
    const usableCounts = total !== undefined && total > 0 && used !== undefined && used >= 0 && used <= total;
    const win = {
      label,
      used: usableCounts ? used : (usedPercent ?? 0),
      total: usableCounts ? total : 100,
      ...(usedPercent !== undefined ? { usedPercent } : {}),
      ...(resetAt !== undefined ? { resetAt } : {}),
    };
    if (!best || (usedPercent !== undefined && (best.pct === undefined || usedPercent > best.pct))) {
      best = { pct: usedPercent, win };
    }
  }
  return best?.win;
}

/**
 * Parse MiniMax Token Plan / Coding Plan (/v1/token_plan/remains) response.
 */
export function parseMiniMaxQuota(raw) {
  const list = Array.isArray(raw?.model_remains) ? raw.model_remains : null;
  if (!list) {
    throw new BalanceError('parse_error', 'MISSING_MODEL_REMAINS', `Missing model_remains; raw=${safeRawSnippet(raw, 600)}`, false);
  }
  const entries = list.filter((item) => item && typeof item === 'object');
  const nowMs = Date.now();
  const windows = [];

  const win5h = pickMiniMaxWindow(entries, '5h', {
    used: 'current_interval_usage_count',
    total: 'current_interval_total_count',
    reportedPercent: 'current_interval_remaining_percent',
    status: 'current_interval_status',
    resetAt: 'end_time',
    remainingMs: 'remains_time',
  }, nowMs);
  if (win5h) windows.push(win5h);

  const win7d = pickMiniMaxWindow(entries, '7d', {
    used: 'current_weekly_usage_count',
    total: 'current_weekly_total_count',
    reportedPercent: 'current_weekly_remaining_percent',
    status: 'current_weekly_status',
    resetAt: 'weekly_end_time',
  }, nowMs);
  if (win7d) windows.push(win7d);

  if (windows.length === 0) {
    throw new BalanceError('parse_error', 'EMPTY_WINDOWS', `No quota windows in MiniMax response; raw=${safeRawSnippet(raw, 600)}`, false);
  }
  const models = entries.map((m) => m.model_name).filter(Boolean).join(', ');
  return { windows, models };
}

/**
 * Parse Volcengine Ark Coding Plan (GetCodingPlanUsage) response.
 * Mirrors arkcli usage plan contract: Level (session/weekly/monthly), Percent, ResetTimestamp (seconds).
 */
export function parseVolcCodingQuota(raw) {
  const result = raw?.Result;
  if (!result || typeof result !== 'object') {
    throw new BalanceError('parse_error', 'MISSING_RESULT', `Missing Result in Volcengine Coding response; raw=${safeRawSnippet(raw, 600)}`, false);
  }
  const list = Array.isArray(result.QuotaUsage) ? result.QuotaUsage : [];
  const levelMap = { session: '5h', weekly: '7d', monthly: '30d' };
  const levelOrder = { session: 0, weekly: 1, monthly: 2 };

  const windows = list
    .filter((item) => item && typeof item === 'object' && toFiniteNumber(item.Percent) !== undefined)
    .sort((a, b) => (levelOrder[a.Level] ?? 9) - (levelOrder[b.Level] ?? 9))
    .map((item) => {
      const pct = percentUsed(toFiniteNumber(item.Percent));
      const ts = toFiniteNumber(item.ResetTimestamp);
      let resetAt;
      if (ts !== undefined) {
        if (ts >= 1_000_000_000_000) resetAt = ts;
        else if (ts >= 1_000_000_000) resetAt = ts * 1000;
      }
      return {
        label: levelMap[item.Level] ?? String(item.Level || 'quota'),
        used: pct,
        total: 100,
        usedPercent: pct,
        ...(resetAt !== undefined ? { resetAt } : {}),
      };
    });

  return {
    windows,
    statusText: typeof result.Status === 'string' ? result.Status : undefined,
    updatedAt: parseEpochMs(
      typeof result.UpdateTimestamp === 'number' && result.UpdateTimestamp < 10_000_000_000
        ? result.UpdateTimestamp * 1000
        : result.UpdateTimestamp,
    ),
  };
}

/** Build readable detail fields from parsed quota windows. */
export function quotaDetail(windows, extra = {}) {
  const detail = { planType: 'Coding Plan', ...extra };
  for (const w of windows) {
    const pct = w.usedPercent ?? (w.total > 0 ? percentUsed((w.used / w.total) * 100) : 0);
    const counts = w.total !== 100 || w.used !== pct ? ` (${w.used}/${w.total})` : '';
    const reset = w.resetAt ? ` · 重置 ${new Date(w.resetAt).toLocaleString()}` : '';
    detail[`window_${w.label}`] = `已用 ${pct}%${counts}${reset}`;
  }
  return detail;
}
