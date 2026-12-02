import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { BalanceError, redact } from './result.js';

function resolveDshHome() {
  const fromEnv = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : '';
  return fromEnv || join(homedir(), '.dsh');
}

export const MIN_INTERVAL_MINUTES = 1;
export const MAX_INTERVAL_MINUTES = 1440;
export const DEFAULT_INTERVAL_MINUTES = 30;
const MAX_TIMER_DELAY_MS = 2_147_483_647;

/**
 * Clamp scheduled interval minutes into safe [1, 1440] integer bounds.
 * @param {unknown} raw
 * @param {number} [fallback]
 * @returns {number}
 */
export function clampIntervalMinutes(raw, fallback = DEFAULT_INTERVAL_MINUTES) {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.min(MAX_INTERVAL_MINUTES, Math.max(MIN_INTERVAL_MINUTES, Math.round(raw)));
}

/**
 * Resolve the persistent schedule JSON file path.
 * Allows test/config override via config.scheduleFilePath.
 * @param {Record<string, any> | undefined} config
 * @returns {string}
 */
export function resolveScheduleFilePath(config) {
  if (config && typeof config.scheduleFilePath === 'string' && config.scheduleFilePath.trim()) {
    return resolve(config.scheduleFilePath.trim());
  }
  return join(resolveDshHome(), 'balance-hub-schedule.json');
}

function readPersistedSchedule(filePath, defaults) {
  const base = {
    enabled: Boolean(defaults?.enabled),
    intervalMinutes: clampIntervalMinutes(defaults?.intervalMinutes, DEFAULT_INTERVAL_MINUTES),
    updatedAt: 0,
  };
  if (!filePath || !existsSync(filePath)) return base;
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return base;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : base.enabled,
      intervalMinutes: clampIntervalMinutes(parsed.intervalMinutes, base.intervalMinutes),
      updatedAt: typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : 0,
    };
  } catch {
    return base;
  }
}

function writePersistedSchedule(filePath, settings) {
  if (!filePath) return;
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
  renameSync(tmpPath, filePath);
}

/**
 * Create the host-side customizable periodic refresh scheduler.
 * @param {{
 *   registry: ReturnType<import('./registry.js').createRegistry>,
 *   config?: Record<string, any>,
 *   onComplete?: (state: any) => void,
 * }} opts
 */
export function createScheduler({ registry, config = {}, onComplete }) {
  const filePath = resolveScheduleFilePath(config);
  const initial = readPersistedSchedule(filePath, config.schedule);

  let enabled = initial.enabled;
  let intervalMinutes = initial.intervalMinutes;
  let updatedAt = initial.updatedAt;
  let running = false;
  let disposed = false;
  let lastRunAt = null;
  let lastStatus = 'idle';
  let lastError = null;
  let nextRunAt = null;
  let timer = null;

  function clearScheduledTimer() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    nextRunAt = null;
  }

  function scheduleNextTick() {
    clearScheduledTimer();
    if (disposed || !enabled) return;
    const delayMs = Math.min(MAX_TIMER_DELAY_MS, intervalMinutes * 60_000);
    nextRunAt = Date.now() + delayMs;
    timer = setTimeout(() => {
      timer = null;
      void triggerRun().finally(() => {
        if (!disposed && enabled) scheduleNextTick();
      });
    }, delayMs);
    timer.unref?.();
  }

  /**
   * Execute one scheduled refresh pass if not already running or disposed.
   */
  async function triggerRun() {
    if (disposed || running) return null;
    running = true;
    try {
      const snap = await registry.getStateSnapshot();
      const hasConfigured =
        Array.isArray(snap?.configured) && snap.configured.some((c) => c.configured && c.enabled !== false);
      if (!hasConfigured) {
        lastRunAt = Date.now();
        lastStatus = 'ok';
        lastError = null;
        return snap;
      }
      registry.invalidate();
      const nextState = await registry.queryAll({ force: true });
      lastRunAt = Date.now();
      lastStatus = 'ok';
      lastError = null;
      onComplete?.(nextState);
      return nextState;
    } catch (err) {
      lastRunAt = Date.now();
      lastStatus = 'error';
      lastError = redact(err?.message || 'Scheduled refresh failed');
      return null;
    } finally {
      running = false;
    }
  }

  /**
   * Return the public schedule status snapshot attached to /api/balance-hub/state.
   */
  function getScheduleState() {
    return {
      enabled,
      intervalMinutes,
      minIntervalMinutes: MIN_INTERVAL_MINUTES,
      maxIntervalMinutes: MAX_INTERVAL_MINUTES,
      running,
      lastRunAt,
      lastStatus,
      lastError,
      nextRunAt: enabled && !disposed ? nextRunAt : null,
      updatedAt,
    };
  }

  /**
   * Validate, persist, and immediately reschedule timer settings.
   * @param {{ enabled?: boolean, intervalMinutes?: number, runNow?: boolean }} patch
   */
  async function updateSchedule(patch) {
    if (!patch || typeof patch !== 'object') {
      throw new BalanceError('unsupported', 'INVALID_REQUEST', 'Request body must be a JSON object', false);
    }

    let nextEnabled = enabled;
    if (Object.prototype.hasOwnProperty.call(patch, 'enabled')) {
      if (typeof patch.enabled !== 'boolean') {
        throw new BalanceError('unsupported', 'INVALID_SCHEDULE', 'enabled must be a boolean', false);
      }
      nextEnabled = patch.enabled;
    }

    let nextInterval = intervalMinutes;
    if (Object.prototype.hasOwnProperty.call(patch, 'intervalMinutes')) {
      const raw = patch.intervalMinutes;
      if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < MIN_INTERVAL_MINUTES || raw > MAX_INTERVAL_MINUTES) {
        throw new BalanceError(
          'unsupported',
          'INVALID_INTERVAL',
          `intervalMinutes must be between ${MIN_INTERVAL_MINUTES} and ${MAX_INTERVAL_MINUTES}`,
          false,
        );
      }
      nextInterval = Math.round(raw);
    }

    enabled = nextEnabled;
    intervalMinutes = nextInterval;
    updatedAt = Date.now();
    writePersistedSchedule(filePath, { enabled, intervalMinutes, updatedAt });

    if (enabled && !disposed) {
      if (patch.runNow === true) {
        clearScheduledTimer();
        await triggerRun();
      }
      scheduleNextTick();
    } else {
      clearScheduledTimer();
    }

    return getScheduleState();
  }

  function start() {
    disposed = false;
    if (enabled) scheduleNextTick();
  }

  function dispose() {
    disposed = true;
    clearScheduledTimer();
  }

  return {
    getScheduleState,
    updateSchedule,
    triggerRun,
    start,
    dispose,
  };
}
