import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

import { BalanceError, redact } from '../result.js';

const CLI_MAX_BUFFER = 2 * 1024 * 1024;
const STDERR_TAIL_CHARS = 400;

/**
 * Official `vela` CLI locations bundled with the OpenDesign desktop app.
 * These are tried before any PATH lookup so the desktop login session is reused.
 */
function officialBinaryCandidates() {
  const candidates = [];
  const home = homedir();
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || join(home, 'AppData', 'Local');
    candidates.push(
      join(localAppData, 'Programs', 'Open Design', 'resources', 'open-design', 'bin', 'vela.exe'),
    );
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Open Design.app/Contents/Resources/open-design/bin/vela');
  } else {
    candidates.push(join(home, '.local', 'share', 'open-design', 'bin', 'vela'));
  }
  return candidates;
}

/**
 * Install locations reported by the Windows uninstall registry.
 * Open Design can be installed outside the default per-user directory
 * (observed: D:\Open Design), which the fixed candidates above miss.
 * Every candidate is still gated by an existsSync check on the official
 * resources/open-design/bin/vela.exe sub-path.
 */
function registryInstallCandidates() {
  if (process.platform !== 'win32') return [];
  const roots = [
    'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  ];
  const candidates = [];
  for (const key of roots) {
    let text = '';
    try {
      text = execFileSync('reg', ['query', key, '/s', '/v', 'InstallLocation'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 5_000,
        maxBuffer: 4 * 1024 * 1024,
      });
    } catch {
      continue; // Key absent or unreadable; other sources still apply.
    }
    for (const line of text.split(/\r?\n/)) {
      const match = /^\s+InstallLocation\s+REG_SZ\s+(.+?)\s*$/.exec(line);
      if (!match) continue;
      const location = match[1].replace(/^"+|"+$/g, '').trim();
      if (location) candidates.push(join(location, 'resources', 'open-design', 'bin', 'vela.exe'));
    }
  }
  return candidates;
}

function pathCandidates() {
  const candidates = [];
  const pathEnv = process.env.PATH || '';
  const names = process.platform === 'win32' ? ['vela.exe', 'vela.cmd', 'vela'] : ['vela'];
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
 * Resolve the official OpenDesign `vela` CLI binary path.
 * When `config.opendesignCliBin` is explicitly set to `''` and no customPath is passed,
 * automatic binary discovery is disabled (useful for deterministic unit tests).
 * @param {string | undefined} customPath
 * @param {Record<string, any> | undefined} config
 * @returns {string}
 */
export function resolveVelaBinary(customPath, config) {
  if (typeof customPath === 'string' && customPath.trim()) {
    return resolve(customPath.trim());
  }
  if (config && Object.prototype.hasOwnProperty.call(config, 'opendesignCliBin')) {
    return typeof config.opendesignCliBin === 'string' && config.opendesignCliBin.trim()
      ? resolve(config.opendesignCliBin.trim())
      : '';
  }
  const fromEnv = typeof process.env.OPENDESIGN_VELA_PATH === 'string'
    ? process.env.OPENDESIGN_VELA_PATH.trim()
    : '';
  if (fromEnv && existsSync(fromEnv)) return resolve(fromEnv);
  for (const candidate of [...officialBinaryCandidates(), ...registryInstallCandidates(), ...pathCandidates()]) {
    try {
      if (existsSync(candidate)) return candidate;
    } catch {
      // Ignore unreadable PATH entries.
    }
  }
  return '';
}

/**
 * Check whether the official OpenDesign `vela` CLI binary exists locally.
 * @param {string | undefined} customPath
 * @param {Record<string, any> | undefined} config
 * @returns {boolean}
 */
export function hasOfficialVelaCli(customPath, config) {
  const bin = resolveVelaBinary(customPath, config);
  if (!bin) return false;
  try {
    return existsSync(bin);
  } catch {
    return false;
  }
}

/** Build the redacted failure for a rejected CLI invocation, keeping the stderr tail. */
function buildVelaFailure(err, args, stderr, timeoutMs, signal) {
  const stderrText = typeof stderr === 'string' ? stderr : '';
  const tail = stderrText.trim().slice(-STDERR_TAIL_CHARS);
  const subcommand = args.filter((arg) => typeof arg === 'string' && !arg.startsWith('-')).slice(0, 2).join(' ');
  const aborted = Boolean(signal?.aborted) || err?.name === 'AbortError';
  const timedOut = !aborted && (err?.killed === true || err?.code === 'ETIMEDOUT' || err?.name === 'TimeoutError');
  const reason = aborted ? '已取消' : timedOut ? `超时 ${timeoutMs ?? '?'}ms` : `退出码 ${err?.code ?? 'unknown'}`;
  const detail = tail || String(err?.message ?? '');
  const error = new BalanceError(
    'upstream_error',
    'OPENDESIGN_CLI_FAILED',
    redact(`vela ${subcommand || '命令'} 执行失败（${reason}）：${detail}`),
    true,
  );
  // Kept only for local classification; never rendered to the UI un-redacted.
  error.stderr = stderrText;
  return error;
}

/**
 * Run the official `vela` CLI and resolve its trimmed stdout.
 * @param {string} bin
 * @param {string[]} args
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<string>}
 */
export function runVelaCli(bin, args, options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : undefined;
  const signal = options.signal;
  return new Promise((resolveRun, rejectRun) => {
    execFile(
      bin,
      args,
      {
        windowsHide: true,
        maxBuffer: CLI_MAX_BUFFER,
        encoding: 'utf8',
        ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
        ...(signal !== undefined ? { signal } : {}),
      },
      (err, stdout, stderr) => {
        if (err) {
          rejectRun(buildVelaFailure(err, args, stderr, timeoutMs, signal));
          return;
        }
        resolveRun(String(stdout ?? '').trim());
      },
    );
  });
}

/**
 * Map a failed `vela` invocation onto a typed BalanceError the panel can act on.
 * @param {unknown} err
 * @returns {BalanceError}
 */
export function classifyVelaFailure(err) {
  const stderr = typeof err?.stderr === 'string' ? err.stderr : '';
  const message = err instanceof Error ? err.message : String(err ?? '');
  const detail = `${stderr}\n${message}`;

  if (
    /api request failed with status (?:401|403)/i.test(detail) ||
    /workspace_not_authorized|workspace_access_revoked|auth_required|forbidden/i.test(detail)
  ) {
    return new BalanceError(
      'auth_failed',
      'OPENDESIGN_AUTH_REQUIRED',
      'OpenDesign 未登录或会话已失效，请先在 OpenDesign 桌面端登录',
      false,
    );
  }
  if (/unknown command|unknown subcommand|no such command|usage:/i.test(detail)) {
    return new BalanceError(
      'unsupported',
      'OPENDESIGN_CLI_TOO_OLD',
      '本机 vela CLI 版本过旧，缺少所需命令；请升级 OpenDesign 桌面端',
      false,
    );
  }
  return new BalanceError('upstream_error', 'OPENDESIGN_CLI_FAILED', redact(message), true);
}
