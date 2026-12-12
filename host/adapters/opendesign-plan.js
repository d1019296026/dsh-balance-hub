import { BalanceError, redact } from '../result.js';
import { parseEpochMs, percentUsed, quotaDetail } from './coding-plan.js';
import {
  classifyVelaFailure,
  hasOfficialVelaCli,
  resolveVelaBinary,
  runVelaCli,
} from './opendesign-cli.js';

export const meta = {
  id: 'opendesign-plan',
  label: 'OpenDesign Coding Plan',
  credKind: 'grant',
  supportedKinds: ['grant'],
  defaultOrigin: 'https://amr-api.open-design.ai',
  hosts: ['amr-api.open-design.ai'],
  // Credit-window quotas only; there is no spend endpoint behind this row.
  spendMode: 'none',
};

/** Official wall-clock budget for `vela billing preflight`. */
const PREFLIGHT_TIMEOUT_MS = 60_000;

/** Official wire format for a USD balance: a decimal string, never a number. */
const USD_BALANCE_RE = /^-?\d+(\.\d+)?$/;
/** Credit counts are non-negative integer strings. */
const CREDIT_COUNT_RE = /^\d+$/;
const FUNDING_SOURCES = ['coding_plan', 'wallet', 'gateway'];
const FUNDING_CHECKS = ['available', 'insufficient', 'unknown'];
const PLAN_TIERS = ['go', 'plus', 'pro', 'max'];
const RESET_MODES = ['activity_triggered', 'anchored_recurring'];

const CLI_MISSING_MESSAGE = '未检测到 OpenDesign 桌面端自带的 vela CLI，请先安装并登录 OpenDesign';
const WORKSPACE_REQUIRED_MESSAGE = '请在 OpenDesign 行中填写工作空间 ID（可通过 vela team-projects list 查看）';

function cliMissing() {
  return new BalanceError('unsupported', 'OPENDESIGN_CLI_MISSING', CLI_MISSING_MESSAGE, false);
}

function workspaceRequired() {
  return new BalanceError('unsupported', 'OPENDESIGN_WORKSPACE_REQUIRED', WORKSPACE_REQUIRED_MESSAGE, false);
}

function invalidPreflight(detail) {
  return new BalanceError(
    'parse_error',
    'OPENDESIGN_PREFLIGHT_INVALID',
    redact(`vela billing preflight 返回的数据未通过官方校验：${detail}`),
    false,
  );
}

/**
 * Resolve the CLI runner: an injected `ctx.runVela` (unit tests) or the official binary.
 * @param {Record<string, any>} payload
 * @param {any} ctx
 * @returns {(args: string[], options: { timeoutMs: number, signal?: AbortSignal }) => Promise<string>}
 */
function resolveRunner(payload, ctx) {
  if (typeof ctx?.runVela === 'function') {
    return (args, options) => ctx.runVela(args, options);
  }
  const velaPath = typeof payload.velaPath === 'string' && payload.velaPath.trim()
    ? payload.velaPath.trim()
    : undefined;
  if (!hasOfficialVelaCli(velaPath, ctx?.config)) throw cliMissing();
  const bin = resolveVelaBinary(velaPath, ctx?.config);
  if (!bin) throw cliMissing();
  return (args, options) => runVelaCli(bin, args, options);
}

/** True when the value is a string carrying a parseable date, as the official parser requires. */
function isDateString(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

/**
 * Normalize a credit count to BigInt.
 * The official parser requires decimal strings, but the shipped CLI (0.1.13)
 * sends JSON numbers. Both are accepted; garbage is rejected, never coerced to 0.
 * @param {unknown} value
 * @returns {bigint | undefined}
 */
function toCreditBigInt(value) {
  if (typeof value === 'string' && CREDIT_COUNT_RE.test(value)) return BigInt(value);
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  return undefined;
}

/** True when a nullable timestamp field is either null or a parseable date string. */
function isNullableDate(value) {
  return value === null || isDateString(value);
}

/**
 * Validate one preflight window exactly like the official parser, returning the
 * offending field name on failure so the error stays actionable.
 * @param {unknown} window
 * @returns {string | undefined}
 */
function invalidWindowReason(window) {
  if (!window || typeof window !== 'object') return 'window 不是对象';
  if (typeof window.policyId !== 'string' || window.policyId.length === 0) return 'policyId 缺失';
  if (!Number.isSafeInteger(window.durationSeconds) || window.durationSeconds <= 0) {
    return 'durationSeconds 非法';
  }
  if (!RESET_MODES.includes(window.resetMode)) return 'resetMode 非法';
  const usedCredits = toCreditBigInt(window.usedCredits);
  const remainingCredits = toCreditBigInt(window.remainingCredits);
  const limitCredits = toCreditBigInt(window.limitCredits);
  if (usedCredits === undefined) return 'usedCredits 非法';
  if (remainingCredits === undefined) return 'remainingCredits 非法';
  if (limitCredits === undefined) return 'limitCredits 非法';
  if (limitCredits <= 0n) return 'limitCredits 必须大于 0';
  if (remainingCredits > limitCredits) return 'remainingCredits 大于 limitCredits';
  if (!isNullableDate(window.windowStart)) return 'windowStart 非法';
  if (!isNullableDate(window.resetsAt)) return 'resetsAt 非法';
  return undefined;
}

/**
 * Validate the whole preflight payload against the official contract.
 * Any failure is a parse_error — an invalid payload is never repaired.
 * @param {any} raw
 * @param {string} requestedWorkspaceId
 */
function validatePreflight(raw, requestedWorkspaceId) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw invalidPreflight('响应不是对象');
  }
  if (raw.schemaVersion !== 1) throw invalidPreflight('schemaVersion 不是 1');
  if (raw.workspaceId !== requestedWorkspaceId) throw invalidPreflight('workspaceId 与请求不一致');
  if (typeof raw.workspaceMemberId !== 'string' || !raw.workspaceMemberId.trim()) {
    throw invalidPreflight('workspaceMemberId 缺失');
  }
  if (!isDateString(raw.generatedAt)) throw invalidPreflight('generatedAt 非法');
  if (typeof raw.balanceUsd !== 'string' || !USD_BALANCE_RE.test(raw.balanceUsd)) {
    throw invalidPreflight('balanceUsd 非法');
  }
  if (!FUNDING_SOURCES.includes(raw.funding)) throw invalidPreflight('funding 非法');
  if (raw.fundingCheck !== undefined && !FUNDING_CHECKS.includes(raw.fundingCheck)) {
    throw invalidPreflight('fundingCheck 非法');
  }
  if (raw.modelCovered !== null && typeof raw.modelCovered !== 'boolean') {
    throw invalidPreflight('modelCovered 非法');
  }

  const plan = raw.codingPlan;
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    throw invalidPreflight('codingPlan 缺失');
  }
  // The official parser pins the nested workspace too; validate it when the CLI
  // sends it, without rejecting older payloads that omit the field entirely.
  if (plan.workspaceId !== undefined && plan.workspaceId !== requestedWorkspaceId) {
    throw invalidPreflight('codingPlan.workspaceId 与请求不一致');
  }
  if (!isDateString(plan.generatedAt)) throw invalidPreflight('codingPlan.generatedAt 非法');
  if (typeof plan.eligible !== 'boolean') throw invalidPreflight('codingPlan.eligible 非法');
  if (plan.tier !== null && !PLAN_TIERS.includes(plan.tier)) throw invalidPreflight('codingPlan.tier 非法');
  if (!Array.isArray(plan.windows)) throw invalidPreflight('codingPlan.windows 缺失');
  if (raw.funding === 'coding_plan' && plan.windows.length === 0) {
    throw invalidPreflight('funding 为 coding_plan 但 windows 为空');
  }
  for (const window of plan.windows) {
    const reason = invalidWindowReason(window);
    if (reason !== undefined) throw invalidPreflight(reason);
  }
  return plan;
}

/** Map an official window duration to the label shown in the panel. */
function windowLabel(durationSeconds) {
  if (durationSeconds === 18_000) return '5h';
  if (durationSeconds === 604_800) return '7d';
  return `${Math.max(1, Math.round(durationSeconds / 3600))}h`;
}

/**
 * Query OpenDesign Coding Plan windows through the official `vela billing preflight`.
 * @param {any} record
 * @param {any} ctx
 */
export async function query(record, ctx) {
  const payload = record?.payload && typeof record.payload === 'object' ? record.payload : {};
  const run = resolveRunner(payload, ctx);

  const workspaceId = String(payload.workspaceId ?? '').trim();
  // `vela team-projects list` is workspace-scoped: the workspace id is an input
  // (VELA_WORKSPACE_ID), not something the CLI can enumerate. There is no
  // official zero-secret discovery command, so an absent id must fail closed
  // instead of guessing or silently querying an arbitrary workspace.
  if (!workspaceId) throw workspaceRequired();

  const args = ['billing', 'preflight', '--workspace-id', workspaceId, '--format', 'json'];
  if (typeof payload.modelId === 'string' && payload.modelId.trim()) {
    args.push('--model', payload.modelId.trim());
  }

  let stdout;
  try {
    stdout = await run(args, { timeoutMs: PREFLIGHT_TIMEOUT_MS, signal: ctx?.signal });
  } catch (err) {
    if (err instanceof BalanceError && err.code === 'OPENDESIGN_CLI_MISSING') throw err;
    throw classifyVelaFailure(err);
  }

  const text = typeof stdout === 'string' ? stdout.trim() : '';
  if (!text) throw invalidPreflight('响应为空');

  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BalanceError(
      'parse_error',
      'OPENDESIGN_PREFLIGHT_INVALID',
      redact(`vela billing preflight 返回的不是 JSON：${text.slice(0, 200)}`),
      false,
    );
  }

  const plan = validatePreflight(raw, workspaceId);

  const windows = plan.windows.map((window) => {
    const used = Number(window.usedCredits);
    const total = Number(window.limitCredits);
    const resetAt = parseEpochMs(window.resetsAt);
    return {
      label: windowLabel(window.durationSeconds),
      used,
      total,
      usedPercent: percentUsed((used / total) * 100),
      ...(resetAt !== undefined ? { resetAt } : {}),
    };
  });

  const detail = quotaDetail(windows, {
    planType: 'OpenDesign Coding Plan',
    ...(plan.tier !== null ? { tier: plan.tier } : {}),
    eligible: plan.eligible,
    funding: raw.funding,
    ...(raw.fundingCheck !== undefined ? { fundingCheck: raw.fundingCheck } : {}),
    ...(raw.modelCovered !== null ? { modelCovered: raw.modelCovered } : {}),
    generatedAt: raw.generatedAt,
    workspaceId,
  });

  return {
    status: 'ok',
    currency: 'credits',
    windows,
    detail,
  };
}
