import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

import { BalanceError, redact } from '../result.js';
import { parseEpochMs, percentUsed, quotaDetail } from './coding-plan.js';

export const meta = {
  id: 'antigravity',
  label: '谷歌 Antigravity',
  credKind: 'grant',
  supportedKinds: ['grant'],
  defaultOrigin: 'https://daily-cloudcode-pa.googleapis.com',
  hosts: ['daily-cloudcode-pa.googleapis.com', 'cloudcode-pa.googleapis.com'],
};

const CLI_TIMEOUT_MS = 35_000;
const CLI_MAX_BUFFER = 2 * 1024 * 1024;

function officialBinaryCandidates() {
  const candidates = [];
  const home = homedir();
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || join(home, 'AppData', 'Local');
    candidates.push(join(localAppData, 'agy', 'bin', 'agy.exe'));
    candidates.push(join(localAppData, 'Programs', 'agy', 'agy.exe'));
  } else {
    candidates.push(join(home, '.local', 'bin', 'agy'));
    candidates.push('/usr/local/bin/agy');
    candidates.push('/opt/homebrew/bin/agy');
  }
  const pathEnv = process.env.PATH || '';
  const names = process.platform === 'win32' ? ['agy.exe', 'agy.cmd', 'agy'] : ['agy'];
  for (const dir of pathEnv.split(delimiter)) {
    const trimmed = dir.trim();
    if (!trimmed) continue;
    for (const binName of names) {
      candidates.push(join(trimmed, binName));
    }
  }
  return candidates;
}

/**
 * Resolve the official Google Antigravity CLI (`agy`) binary path.
 * When `config.antigravityCliBin` is explicitly set to `''` and no customPath is passed,
 * automatic binary discovery is disabled (useful for deterministic unit tests).
 * @param {string | undefined} customPath
 * @param {Record<string, any> | undefined} config
 * @returns {string}
 */
export function resolveAgyBinary(customPath, config) {
  if (typeof customPath === 'string' && customPath.trim()) {
    return resolve(customPath.trim());
  }
  if (config && Object.prototype.hasOwnProperty.call(config, 'antigravityCliBin')) {
    return typeof config.antigravityCliBin === 'string' && config.antigravityCliBin.trim()
      ? resolve(config.antigravityCliBin.trim())
      : '';
  }
  const fromEnv = typeof process.env.AGY_BIN === 'string' ? process.env.AGY_BIN.trim() : '';
  if (fromEnv && existsSync(fromEnv)) return resolve(fromEnv);
  for (const candidate of officialBinaryCandidates()) {
    try {
      if (existsSync(candidate)) return candidate;
    } catch {
      // Ignore unreadable PATH entries.
    }
  }
  return '';
}

/**
 * Check whether the official `agy` CLI binary exists locally.
 * @param {string | undefined} customPath
 * @param {Record<string, any> | undefined} config
 * @returns {boolean}
 */
export function hasOfficialAgyCli(customPath, config) {
  const bin = resolveAgyBinary(customPath, config);
  if (!bin) return false;
  try {
    return existsSync(bin);
  } catch {
    return false;
  }
}

function classifyGroupLabel(groupName, bucketId) {
  const id = String(bucketId || '').toLowerCase();
  const name = String(groupName || '').toLowerCase();
  if (id.includes('argon') || name.includes('argon')) return 'Argon';
  if (id.startsWith('gemini-') || name.includes('gemini')) return 'Gemini';
  if (id.startsWith('3p-') || name.includes('claude') || name.includes('gpt')) return 'Claude';
  return String(groupName || 'Quota').trim() || 'Quota';
}

function classifyWindowLabel(windowValue, bucketId, bucketName) {
  const w = String(windowValue || '').toLowerCase();
  const id = String(bucketId || '').toLowerCase();
  const name = String(bucketName || '').toLowerCase();
  if (w === '5h' || id.endsWith('-5h') || name.includes('five hour') || name.includes('5-hour')) return '5h';
  if (w === 'weekly' || id.endsWith('-weekly') || name.includes('weekly')) return '7d';
  return w || id || 'window';
}

const GROUP_ORDER = { Gemini: 0, Argon: 1, Claude: 2 };
const WINDOW_ORDER = { '5h': 0, '7d': 1 };

function makeWindow(groupShort, winShort, remainingFraction, resetTime) {
  if (typeof remainingFraction !== 'number' || !Number.isFinite(remainingFraction)) return undefined;
  const clamped = Math.min(Math.max(remainingFraction, 0), 1);
  const usedPercent = percentUsed((1 - clamped) * 100);
  const resetAt = parseEpochMs(resetTime);
  return {
    groupOrder: GROUP_ORDER[groupShort] ?? 9,
    winOrder: WINDOW_ORDER[winShort] ?? 9,
    window: {
      label: `${groupShort} ${winShort}`,
      used: usedPercent,
      total: 100,
      usedPercent,
      ...(resetAt !== undefined ? { resetAt } : {}),
    },
  };
}

function parseTabResponseFallback(responseText) {
  if (typeof responseText !== 'string' || !responseText.trim()) return [];
  const entries = [];
  for (const rawLine of responseText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const cols = line.split('\t');
    if (cols.length < 3) continue;
    const [groupName, winName, pctText, resetIso] = cols;
    const match = /(\d+(?:\.\d+)?)\s*%/.exec(pctText);
    if (!match) continue;
    const remPct = Number(match[1]);
    if (!Number.isFinite(remPct)) continue;
    const groupShort = classifyGroupLabel(groupName, '');
    const winShort = classifyWindowLabel('', '', winName);
    const item = makeWindow(groupShort, winShort, remPct / 100, resetIso);
    if (item) entries.push(item);
  }
  return entries;
}

/**
 * Parse official `agy -p /usage --output-format json` payload into normalized balance-hub windows.
 * @param {any} payload
 */
export function parseAgyUsageOutput(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new BalanceError('parse_error', 'INVALID_AGY_OUTPUT', 'Official agy CLI returned invalid JSON', false);
  }

  if (payload.status && String(payload.status).toUpperCase() !== 'SUCCESS') {
    const msg = redact(payload.error || payload.message || payload.response || `agy status: ${payload.status}`);
    if (/auth|login|sign\s*in|credential|unauthenticated|401/i.test(msg)) {
      throw new BalanceError('auth_failed', 'AGY_AUTH_REQUIRED', msg, false);
    }
    throw new BalanceError('upstream_error', 'AGY_CLI_ERROR', msg, true);
  }

  const groups = Array.isArray(payload?.command?.data?.groups) ? payload.command.data.groups : [];
  const collected = [];

  for (const group of groups) {
    if (!group || typeof group !== 'object') continue;
    const buckets = Array.isArray(group.buckets) ? group.buckets : [];
    for (const bucket of buckets) {
      if (!bucket || typeof bucket !== 'object') continue;
      const groupShort = classifyGroupLabel(group.name, bucket.id);
      const winShort = classifyWindowLabel(bucket.window, bucket.id, bucket.name);
      const item = makeWindow(groupShort, winShort, bucket.remaining_fraction, bucket.reset_time);
      if (item) collected.push(item);
    }
  }

  const finalItems = collected.length > 0 ? collected : parseTabResponseFallback(payload.response);
  if (finalItems.length === 0) {
    throw new BalanceError(
      'parse_error',
      'NO_QUOTA_WINDOWS',
      'Official agy CLI /usage returned no quota buckets',
      true,
    );
  }

  finalItems.sort((a, b) => (a.groupOrder - b.groupOrder) || (a.winOrder - b.winOrder));
  const windows = finalItems.map((item) => item.window);

  const extra = {
    source: 'agy CLI (/usage)',
  };
  for (const group of groups) {
    if (group?.name && group?.description) {
      extra[String(group.name)] = String(group.description);
    }
  }

  return {
    status: 'ok',
    currency: 'credits',
    windows,
    detail: quotaDetail(windows, extra),
  };
}

function defaultExecCli(binPath, args, { env, timeoutMs, signal }) {
  return new Promise((resolveExec, rejectExec) => {
    execFile(
      binPath,
      args,
      {
        env,
        timeout: timeoutMs,
        maxBuffer: CLI_MAX_BUFFER,
        windowsHide: true,
        signal,
      },
      (err, stdout, stderr) => {
        if (err) {
          rejectExec(Object.assign(err, { stdout, stderr }));
          return;
        }
        resolveExec({ stdout, stderr });
      },
    );
  });
}

function extractLastJsonObject(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].startsWith('{') && lines[i].endsWith('}')) {
      try {
        return JSON.parse(lines[i]);
      } catch {
        // Keep scanning previous lines if a line looked JSON-like.
      }
    }
  }
  const trimmed = String(text || '').trim();
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
  }
  throw new BalanceError('parse_error', 'MISSING_AGY_JSON', 'Official agy CLI did not emit JSON output', true);
}

/**
 * Query Google Antigravity plan quotas directly via official `agy -p /usage --output-format json`.
 * @param {any} record
 * @param {any} ctx
 */
export async function query(record, ctx) {
  const payload = record?.kind === 'grant' && record.payload && typeof record.payload === 'object' ? record.payload : {};
  const customBin = typeof payload.agyPath === 'string' && payload.agyPath.trim() ? payload.agyPath.trim() : undefined;
  const binPath = resolveAgyBinary(customBin, ctx.config);

  if (!binPath || (!ctx.execCli && !existsSync(binPath))) {
    throw new BalanceError(
      'unconfigured',
      'AGY_BIN_NOT_FOUND',
      '未找到官方 agy CLI 可执行文件，请先安装 Google Antigravity CLI 或在配置中指定 agy 路径',
      false,
    );
  }

  const env = { ...process.env };
  const proxyUrl = typeof payload.proxyUrl === 'string' && payload.proxyUrl.trim() ? payload.proxyUrl.trim() : '';
  if (proxyUrl) {
    let parsedProxy;
    try {
      parsedProxy = new URL(proxyUrl);
    } catch {
      throw new BalanceError('unsupported', 'INVALID_PROXY_URL', 'Invalid proxy URL', false);
    }
    if (!['http:', 'https:', 'socks5:', 'socks5h:', 'socks4:'].includes(parsedProxy.protocol)) {
      throw new BalanceError('unsupported', 'INVALID_PROXY_URL', 'Unsupported proxy protocol', false);
    }
    env.HTTP_PROXY = proxyUrl;
    env.HTTPS_PROXY = proxyUrl;
    env.ALL_PROXY = proxyUrl;
  }

  const execCli = typeof ctx.execCli === 'function' ? ctx.execCli : defaultExecCli;
  const timeoutMs = Math.max(Number(ctx.timeoutMs) || 15_000, CLI_TIMEOUT_MS);
  const args = ['-p', '/usage', '--output-format', 'json', '--print-timeout', '25s'];

  let result;
  try {
    result = await execCli(binPath, args, {
      env,
      timeoutMs,
      signal: ctx.signal,
    });
  } catch (err) {
    const combined = redact(`${err?.message || ''}\n${err?.stderr || ''}\n${err?.stdout || ''}`);
    if (err?.code === 'ENOENT') {
      throw new BalanceError('unconfigured', 'AGY_BIN_NOT_FOUND', `官方 agy CLI 不存在: ${binPath}`, false);
    }
    if (err?.killed || err?.code === 'ETIMEDOUT' || err?.name === 'AbortError' || ctx.signal?.aborted) {
      throw new BalanceError('timeout', 'AGY_TIMEOUT', '调用官方 agy /usage 超时，请检查网络或代理设置', true);
    }
    if (/auth|login|sign\s*in|unauthenticated|credential|401|token/i.test(combined)) {
      throw new BalanceError('auth_failed', 'AGY_AUTH_REQUIRED', `官方 agy CLI 尚未登录或凭证已失效: ${combined}`, false);
    }
    if (/econn|enotfound|etimedout|network|tls|proxy|reset|socket/i.test(combined)) {
      throw new BalanceError('network_error', 'AGY_NETWORK_ERROR', `连接 Google 服务失败: ${combined}`, true);
    }
    throw new BalanceError('upstream_error', 'AGY_CLI_FAILED', combined || '官方 agy CLI 执行失败', true);
  }

  let parsedJson;
  try {
    parsedJson = extractLastJsonObject(result?.stdout);
  } catch (err) {
    if (err instanceof BalanceError) throw err;
    throw new BalanceError('parse_error', 'INVALID_AGY_JSON', '无法解析官方 agy /usage 返回的 JSON', false);
  }

  return parseAgyUsageOutput(parsedJson);
}
