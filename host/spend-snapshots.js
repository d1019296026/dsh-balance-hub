import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { redact, roundMoney } from './result.js';
import { todayShanghaiDate } from './spend.js';

const SNAPSHOT_VERSION = 1;

function resolveDshHome() {
  const fromEnv = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : '';
  return fromEnv || join(homedir(), '.dsh');
}

/**
 * Resolve the persistent same-day balance snapshot file path.
 * @param {Record<string, any> | undefined} config
 * @returns {string}
 */
export function resolveSpendSnapshotFilePath(config) {
  if (config && typeof config.spendSnapshotFilePath === 'string' && config.spendSnapshotFilePath.trim()) {
    return resolve(config.spendSnapshotFilePath.trim());
  }
  return join(resolveDshHome(), 'balance-hub-spend-snapshots.json');
}

/**
 * Hash only the stable account identity needed to avoid comparing two different
 * accounts. Raw API keys, SecretKeys and other secrets are never persisted.
 * @param {any} record
 * @returns {string}
 */
export function credentialFingerprint(record) {
  let identity;
  if (record?.kind === 'api-key') {
    identity = ['api-key', record.key ?? '', record.env?.BALANCE_HUB_BASE_URL ?? ''];
  } else if (record?.kind === 'grant') {
    identity = [
      'grant',
      record.payload?.accessKey ?? '',
      record.payload?.region ?? '',
      record.payload?.baseUrl ?? '',
    ];
  } else {
    identity = ['unknown'];
  }
  return createHash('sha256').update(JSON.stringify(identity), 'utf8').digest('hex');
}

function readPersistedSnapshots(filePath) {
  if (!filePath || !existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || !parsed.entries || typeof parsed.entries !== 'object') return {};
    const entries = {};
    for (const [id, raw] of Object.entries(parsed.entries)) {
      if (!raw || typeof raw !== 'object' || typeof raw.date !== 'string' || !raw.date) continue;
      if (typeof raw.fingerprint !== 'string' || !raw.fingerprint) continue;
      if (!['CNY', 'USD'].includes(raw.currency)) continue;
      if (typeof raw.baselineBalance !== 'number' || !Number.isFinite(raw.baselineBalance)) continue;
      if (typeof raw.baselineAt !== 'number' || !Number.isFinite(raw.baselineAt)) continue;
      if (typeof raw.estimatedSpend !== 'number' || !Number.isFinite(raw.estimatedSpend)) continue;
      if (typeof raw.samples !== 'number' || !Number.isFinite(raw.samples) || raw.samples < 1) continue;
      entries[id] = {
        date: raw.date,
        fingerprint: raw.fingerprint,
        currency: raw.currency,
        baselineBalance: raw.baselineBalance,
        baselineAt: raw.baselineAt,
        estimatedSpend: raw.estimatedSpend,
        samples: Math.floor(raw.samples),
      };
    }
    return entries;
  } catch {
    return {};
  }
}

function writePersistedSnapshots(filePath, entries) {
  if (!filePath) return;
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  const payload = {
    version: SNAPSHOT_VERSION,
    updatedAt: Date.now(),
    entries,
  };
  writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  renameSync(tmpPath, filePath);
}

/**
 * Create a persistent store for same-day balance-delta spend estimates.
 *
 * Only fresh successful queries should call observe(); cache hits must not be
 * recorded as new samples. The first sample of a day establishes a baseline and
 * intentionally has no todaySpend value yet.
 * @param {{ config?: Record<string, any> }} [opts]
 */
export function createSpendSnapshotStore({ config = {} } = {}) {
  const filePath = resolveSpendSnapshotFilePath(config);
  let entries = readPersistedSnapshots(filePath);

  function persistSafely(result) {
    try {
      writePersistedSnapshots(filePath, entries);
    } catch (err) {
      result.detail.todaySpendPersistError = redact(err?.message || 'Failed to persist spend snapshot');
    }
    return result;
  }

  /**
   * Record one fresh balance sample and attach a same-day spend estimate.
   * @param {string} id
   * @param {any} record
   * @param {Record<string, any>} result
   * @param {{ now?: number, spendMode?: string }} [options]
   * @returns {Record<string, any>}
   */
  function observe(id, record, result, options = {}) {
    if (options.spendMode !== 'balance-delta') return result;
    if (result?.status !== 'ok') return result;
    if (!['CNY', 'USD'].includes(result.currency)) return result;
    const balance = roundMoney(result.totalBalance);
    if (balance === undefined) return result;

    const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now();
    const today = todayShanghaiDate(new Date(now));
    const fingerprint = credentialFingerprint(record);
    for (const [key, value] of Object.entries(entries)) {
      if (value.date !== today) delete entries[key];
    }

    const previous = entries[id];
    const sameAccount =
      previous &&
      previous.date === today &&
      previous.fingerprint === fingerprint &&
      previous.currency === result.currency;

    const detail = { ...(result.detail && typeof result.detail === 'object' ? result.detail : {}) };
    let next;
    let todaySpend;
    let note;

    if (!sameAccount) {
      next = {
        date: today,
        fingerprint,
        currency: result.currency,
        baselineBalance: balance,
        baselineAt: now,
        estimatedSpend: 0,
        samples: 1,
      };
      note = '今日首次快照；同日再次查询后按余额差值估算消费';
    } else {
      const delta = roundMoney(previous.baselineBalance - balance);
      if (delta < 0) {
        next = {
          date: today,
          fingerprint,
          currency: result.currency,
          baselineBalance: balance,
          baselineAt: now,
          estimatedSpend: 0,
          samples: previous.samples + 1,
        };
        note = '余额较上次增加（可能充值/退款），无法据此计算消费，已重置估算基线';
      } else {
        const estimatedSpend = roundMoney(previous.estimatedSpend + delta);
        next = {
          date: today,
          fingerprint,
          currency: result.currency,
          baselineBalance: balance,
          baselineAt: now,
          estimatedSpend,
          samples: previous.samples + 1,
        };
        todaySpend = estimatedSpend;
        note = `按同日 ${next.samples} 次余额快照估算；充值导致余额增加时不累计`;
      }
      detail.todaySpendPreviousBalance = previous.baselineBalance;
    }

    entries[id] = next;
    detail.todaySpendSource = '同日余额快照差值（Asia/Shanghai）';
    detail.todaySpendNote = note;
    detail.todaySpendSamples = next.samples;
    detail.todaySpendBaselineAt = next.baselineAt;
    detail.todaySpendCurrentBalance = balance;

    const observed = {
      ...result,
      ...(todaySpend !== undefined ? { todaySpend } : {}),
      detail,
    };
    return persistSafely(observed);
  }

  function reset(id) {
    if (!id) {
      entries = {};
    } else {
      delete entries[id];
    }
    try {
      writePersistedSnapshots(filePath, entries);
    } catch {
      // Snapshot persistence is best-effort and must never break credential changes.
    }
  }

  return {
    filePath,
    observe,
    reset,
  };
}
