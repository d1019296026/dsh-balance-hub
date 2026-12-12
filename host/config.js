export { PROVIDER_ORDER } from './providers.js';

const clamp = (val, min, max, fallback) => {
  const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return Math.min(max, Math.max(min, n));
};

/**
 * Normalize raw plugin configuration with safe defaults and bounds.
 * Kept dependency-free so local link-installed bundles never fail bare-specifier resolution.
 * @param {Record<string, any>} [raw]
 */
export function normalizeConfig(raw) {
  const cfg = raw && typeof raw === 'object' ? raw : {};
  const disabledProviders = {};
  if (cfg.disabledProviders && typeof cfg.disabledProviders === 'object') {
    for (const [k, v] of Object.entries(cfg.disabledProviders)) {
      if (typeof v === 'boolean') disabledProviders[k] = v;
    }
  }
  const schedule = {};
  if (cfg.schedule && typeof cfg.schedule === 'object') {
    if (typeof cfg.schedule.enabled === 'boolean') schedule.enabled = cfg.schedule.enabled;
    if (typeof cfg.schedule.intervalMinutes === 'number' && Number.isFinite(cfg.schedule.intervalMinutes)) {
      schedule.intervalMinutes = cfg.schedule.intervalMinutes;
    }
  }
  return {
    cacheTtlMs: clamp(cfg.cacheTtlMs, 10_000, 3_600_000, 60_000),
    requestTimeoutMs: clamp(cfg.requestTimeoutMs, 2_000, 60_000, 15_000),
    maxResponseBytes: clamp(cfg.maxResponseBytes, 4_096, 262_144, 262_144),
    warnBalanceThreshold: Math.max(0, typeof cfg.warnBalanceThreshold === 'number' && Number.isFinite(cfg.warnBalanceThreshold) ? cfg.warnBalanceThreshold : 50),
    lowBalanceThreshold: Math.max(0, typeof cfg.lowBalanceThreshold === 'number' && Number.isFinite(cfg.lowBalanceThreshold) ? cfg.lowBalanceThreshold : 10),
    disabledProviders,
    ...(Object.prototype.hasOwnProperty.call(cfg, 'antigravityCliBin') ? { antigravityCliBin: cfg.antigravityCliBin } : {}),
    ...(Object.prototype.hasOwnProperty.call(cfg, 'opendesignCliBin') ? { opendesignCliBin: cfg.opendesignCliBin } : {}),
    ...(typeof cfg.scheduleFilePath === 'string' && cfg.scheduleFilePath.trim() ? { scheduleFilePath: cfg.scheduleFilePath.trim() } : {}),
    ...(typeof cfg.preferencesFilePath === 'string' && cfg.preferencesFilePath.trim()
      ? { preferencesFilePath: cfg.preferencesFilePath.trim() }
      : {}),
    ...(typeof cfg.spendSnapshotFilePath === 'string' && cfg.spendSnapshotFilePath.trim()
      ? { spendSnapshotFilePath: cfg.spendSnapshotFilePath.trim() }
      : {}),
    schedule,
  };
}
