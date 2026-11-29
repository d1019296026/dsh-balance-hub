import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { BalanceError, redact } from '../result.js';
import { parseEpochMs, percentUsed, quotaDetail } from './coding-plan.js';

export const meta = {
  id: 'antigravity',
  label: '谷歌 Antigravity',
  credKind: 'grant',
  supportedKinds: ['grant'],
  defaultOrigin: 'http://127.0.0.1',
  hosts: ['127.0.0.1', 'localhost'],
};

const REFRESH_WAIT_MS = 2_400;
const REFRESH_POLL_MS = 400;
const LOCAL_MAX_BYTES = 1_048_576;

/**
 * Resolve the DSH home directory from environment or OS home.
 * @returns {string}
 */
export function resolveDshHome() {
  const fromEnv = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : '';
  return fromEnv || join(homedir(), '.dsh');
}

/**
 * Resolve the path to dsh-agy-link's local pool.json file.
 * When config.antigravityPoolPath is explicitly '' (empty string) and no customPath is given,
 * local auto-detection is disabled unless an explicit path or HTTP endpoint is supplied.
 * @param {string | undefined} customPath
 * @param {Record<string, any> | undefined} config
 * @returns {string}
 */
export function resolveAntigravityPoolPath(customPath, config) {
  if (typeof customPath === 'string' && customPath.trim()) {
    return resolve(customPath.trim());
  }
  if (config && Object.prototype.hasOwnProperty.call(config, 'antigravityPoolPath')) {
    return typeof config.antigravityPoolPath === 'string' && config.antigravityPoolPath.trim()
      ? resolve(config.antigravityPoolPath.trim())
      : '';
  }
  return join(resolveDshHome(), 'agy-accounts', 'pool.json');
}

/**
 * Check whether an Antigravity pool.json snapshot exists locally.
 * @param {string | undefined} customPath
 * @param {Record<string, any> | undefined} config
 * @returns {boolean}
 */
export function hasLocalPoolSnapshot(customPath, config) {
  const p = resolveAntigravityPoolPath(customPath, config);
  if (!p) return false;
  try {
    return existsSync(p);
  } catch {
    return false;
  }
}

function formatPlanTier(tier) {
  if (typeof tier !== 'string' || !tier.trim()) return 'Antigravity';
  const normalized = tier.trim().toLowerCase();
  if (normalized === 'pro') return 'Pro';
  if (normalized === 'ultra') return 'Ultra';
  if (normalized === 'free') return 'Free';
  if (normalized === 'enterprise') return 'Enterprise';
  return tier.trim();
}

function makeFractionWindow(label, fraction, resetIso) {
  if (typeof fraction !== 'number' || !Number.isFinite(fraction)) return undefined;
  const clampedRem = Math.min(Math.max(fraction, 0), 1);
  const usedPct = percentUsed((1 - clampedRem) * 100);
  const resetAt = parseEpochMs(resetIso);
  return {
    label,
    used: usedPct,
    total: 100,
    usedPercent: usedPct,
    ...(resetAt !== undefined ? { resetAt } : {}),
  };
}

function extractAccountWindows(quotas) {
  if (!quotas || typeof quotas !== 'object') return [];
  const windows = [];

  const g = quotas.google;
  if (g && typeof g === 'object') {
    const w5h = makeFractionWindow('Gemini 5h', g.remainingFraction, g.resetTime);
    if (w5h) windows.push(w5h);
    const w7d = makeFractionWindow('Gemini 7d', g.weeklyFraction, g.weeklyResetTime);
    if (w7d) windows.push(w7d);
  }

  const argon = quotas.argon;
  if (argon && typeof argon === 'object') {
    const hasArgonFrac = typeof argon.weeklyFraction === 'number' || typeof argon.remainingFraction === 'number';
    if (hasArgonFrac) {
      const frac = typeof argon.weeklyFraction === 'number' ? argon.weeklyFraction : argon.remainingFraction;
      const reset = argon.weeklyResetTime ?? argon.resetTime;
      const wArgon = makeFractionWindow('Argon 7d', frac, reset);
      if (wArgon) windows.push(wArgon);
    }
  }

  const claude = quotas.anthropic && typeof quotas.anthropic === 'object'
    ? quotas.anthropic
    : quotas.openai && typeof quotas.openai === 'object'
      ? quotas.openai
      : undefined;
  if (claude) {
    const w5h = makeFractionWindow('Claude 5h', claude.remainingFraction, claude.resetTime);
    if (w5h) windows.push(w5h);
    const w7d = makeFractionWindow('Claude 7d', claude.weeklyFraction, claude.weeklyResetTime);
    if (w7d) windows.push(w7d);
  }

  return windows;
}

function maxQuotaUpdatedAt(poolData) {
  let latest = 0;
  for (const acc of poolData?.accounts ?? []) {
    if (!acc?.quotas || typeof acc.quotas !== 'object') continue;
    for (const q of Object.values(acc.quotas)) {
      if (typeof q?.updatedAt === 'number' && Number.isFinite(q.updatedAt) && q.updatedAt > latest) {
        latest = q.updatedAt;
      }
    }
  }
  return latest;
}

function pickTargetAccount(accounts, poolData, accountFilter) {
  const filter = typeof accountFilter === 'string' ? accountFilter.trim().toLowerCase() : '';
  if (filter) {
    const match = accounts.find(
      (a) =>
        String(a?.id || '').toLowerCase() === filter ||
        String(a?.email || '').toLowerCase() === filter ||
        String(a?.alias || '').toLowerCase() === filter,
    );
    if (!match) {
      throw new BalanceError('unconfigured', 'ACCOUNT_NOT_FOUND', `Account "${accountFilter}" not found in Antigravity pool`, false);
    }
    return match;
  }

  const enabled = accounts.filter((a) => a && a.enabled !== false);
  const candidates = enabled.length > 0 ? enabled : accounts;
  const preferredIds = [
    poolData?.resolvedActiveAccountIds?.google,
    poolData?.activeAccountIds?.google,
    poolData?.lastActiveAccountId,
    poolData?.primaryAccountId,
  ].filter((v) => typeof v === 'string' && v);

  for (const id of preferredIds) {
    const hit = candidates.find((a) => a.id === id && a.quotas && Object.keys(a.quotas).length > 0);
    if (hit) return hit;
  }
  return candidates.find((a) => a.quotas && Object.keys(a.quotas).length > 0) ?? candidates[0];
}

function summarizeAccountCompact(acc) {
  const name = acc.email || acc.alias || acc.id;
  const tier = formatPlanTier(acc.planTier);
  const wins = extractAccountWindows(acc.quotas);
  if (wins.length === 0) {
    const reason = acc.authRequired ? '需重新登录' : acc.enabled === false ? '已停用' : '暂无配额数据';
    return `${name} (${tier}) · ${reason}`;
  }
  const parts = wins.map((w) => `${w.label} 剩 ${percentUsed(100 - w.usedPercent)}%`);
  return `${name} (${tier}) · ${parts.join(' / ')}`;
}

/**
 * Parse a dsh-agy-link pool snapshot into normalized balance-hub quota output.
 * @param {any} poolData
 * @param {{ accountFilter?: string, sourceLabel?: string }} [options]
 */
export function parseAntigravityPool(poolData, { accountFilter, sourceLabel = 'pool.json' } = {}) {
  const accounts = Array.isArray(poolData?.accounts) ? poolData.accounts : null;
  if (!accounts) {
    throw new BalanceError('parse_error', 'INVALID_POOL_DATA', 'Invalid Antigravity pool snapshot', false);
  }
  if (accounts.length === 0) {
    throw new BalanceError('unconfigured', 'NO_ACCOUNTS', 'Antigravity 账号池中暂无已登录账号', false);
  }

  const acc = pickTargetAccount(accounts, poolData, accountFilter);
  const windows = extractAccountWindows(acc.quotas);
  if (windows.length === 0) {
    if (acc.authRequired) {
      throw new BalanceError(
        'auth_failed',
        'AGY_AUTH_REQUIRED',
        redact(acc.authError || 'Google Antigravity 账号需重新登录'),
        false,
      );
    }
    if (acc.quotaUnavailableReason) {
      throw new BalanceError(
        'upstream_error',
        String(acc.quotaUnavailableReason).toUpperCase(),
        redact(acc.quotaUnavailableMessage || `Antigravity 配额不可用: ${acc.quotaUnavailableReason}`),
        true,
      );
    }
    throw new BalanceError(
      'parse_error',
      'NO_QUOTA_WINDOWS',
      'Antigravity 账号尚未采集到配额数据，请在 agy-link 刷新一次',
      true,
    );
  }

  const tier = formatPlanTier(acc.planTier);
  const enabledCount = accounts.filter((a) => a && a.enabled !== false).length;
  const accountLabel = acc.email || acc.alias || acc.id;
  const latestUpdated = maxQuotaUpdatedAt({ accounts: [acc] });

  const extra = {
    plan: accountLabel,
    planType: tier,
    account: accountLabel,
    accounts: `${enabledCount}/${accounts.length}`,
    source: sourceLabel,
    ...(latestUpdated > 0 ? { quotaUpdatedAt: new Date(latestUpdated).toISOString() } : {}),
  };

  if (accounts.length > 1) {
    accounts.forEach((item, idx) => {
      extra[`account_${idx + 1}`] = summarizeAccountCompact(item);
    });
  }

  return {
    status: 'ok',
    currency: 'credits',
    windows,
    detail: quotaDetail(windows, extra),
  };
}

function sleep(ms, signal) {
  return new Promise((resolveSleep) => {
    if (signal?.aborted) {
      resolveSleep();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolveSleep();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolveSleep();
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

async function readPoolFromDisk(poolPath) {
  if (!poolPath || !existsSync(poolPath)) return null;
  let text;
  try {
    text = await readFile(poolPath, 'utf8');
  } catch (err) {
    throw new BalanceError('upstream_error', 'POOL_READ_FAILED', redact(err?.message || 'Failed to read pool.json'), false);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new BalanceError('parse_error', 'INVALID_POOL_JSON', 'pool.json contains invalid JSON', false);
  }
}

async function fetchAgyLinkPoolHttp(ctx, origin) {
  const { status, json } = await ctx.fetchJson(`${origin}/plugins/agy-link/pool`, {
    method: 'GET',
    timeoutMs: Math.min(ctx.timeoutMs ?? 5_000, 5_000),
    maxBytes: LOCAL_MAX_BYTES,
    signal: ctx.signal,
  });
  if (status >= 200 && status < 300 && json && Array.isArray(json.accounts)) {
    return json;
  }
  return null;
}

/**
 * Query Google Antigravity plan quotas via local dsh-agy-link HTTP endpoints or pool.json.
 * @param {any} record
 * @param {any} ctx
 */
export async function query(record, ctx) {
  const payload = record?.kind === 'grant' && record.payload && typeof record.payload === 'object' ? record.payload : {};
  const customPath = typeof payload.poolPath === 'string' && payload.poolPath.trim() ? payload.poolPath.trim() : undefined;
  const accountFilter = typeof payload.accountId === 'string' && payload.accountId.trim() ? payload.accountId.trim() : undefined;

  // Prefer live agy-link loopback API when no external poolPath override is set and localPort is known.
  if (!customPath && typeof ctx.localPort === 'number' && ctx.localPort > 0 && typeof ctx.fetchJson === 'function') {
    const origin = `http://127.0.0.1:${ctx.localPort}`;
    try {
      let poolData = await fetchAgyLinkPoolHttp(ctx, origin);
      if (poolData && ctx.force) {
        const beforeUpdated = maxQuotaUpdatedAt(poolData);
        await ctx.fetchJson(`${origin}/plugins/agy-link/pool/refresh-quota`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
          timeoutMs: 3_000,
          maxBytes: LOCAL_MAX_BYTES,
          signal: ctx.signal,
        }).catch(() => null);

        const deadline = Date.now() + REFRESH_WAIT_MS;
        while (Date.now() < deadline && !ctx.signal?.aborted) {
          await sleep(REFRESH_POLL_MS, ctx.signal);
          const refreshed = await fetchAgyLinkPoolHttp(ctx, origin).catch(() => null);
          if (refreshed) {
            poolData = refreshed;
            if (maxQuotaUpdatedAt(refreshed) > beforeUpdated) break;
          }
        }
      }
      if (poolData) {
        return parseAntigravityPool(poolData, { accountFilter, sourceLabel: 'agy-link HTTP' });
      }
    } catch {
      // Fall through to pool.json on disk when agy-link HTTP route is unavailable.
    }
  }

  const poolPath = resolveAntigravityPoolPath(customPath, ctx.config);
  const diskData = await readPoolFromDisk(poolPath);
  if (diskData) {
    return parseAntigravityPool(diskData, { accountFilter, sourceLabel: 'pool.json' });
  }

  throw new BalanceError(
    'unconfigured',
    'AGY_POOL_NOT_FOUND',
    '未检测到 dsh-agy-link 账号池文件（pool.json），请先在 Antigravity 插件登录账号或指定 pool.json 路径',
    false,
  );
}
