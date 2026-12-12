import { BalanceError, redact, roundMoney } from '../result.js';
import { applySpend } from '../spend.js';
import {
  classifyVelaFailure,
  hasOfficialVelaCli,
  resolveVelaBinary,
  runVelaCli,
} from './opendesign-cli.js';

export const meta = {
  id: 'opendesign',
  label: 'OpenDesign 钱包',
  credKind: 'grant',
  supportedKinds: ['grant'],
  defaultOrigin: 'https://amr-api.open-design.ai',
  hosts: ['amr-api.open-design.ai'],
  // Wallet balance is money: the registry derives spend from balance snapshots.
  spendMode: 'balance-delta',
};

/** Wall-clock budget for `vela billing summary`. */
const SUMMARY_TIMEOUT_MS = 30_000;

/** Official wire format for a USD balance: a decimal string, never a number. */
const USD_BALANCE_RE = /^-?\d+(\.\d+)?$/;
/** Credit buckets are non-negative integer strings. */
const CREDIT_COUNT_RE = /^\d+$/;

const CLI_MISSING_MESSAGE = '未检测到 OpenDesign 桌面端自带的 vela CLI，请先安装并登录 OpenDesign';

function cliMissing() {
  return new BalanceError('unsupported', 'OPENDESIGN_CLI_MISSING', CLI_MISSING_MESSAGE, false);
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

/** Trim a non-empty string, or undefined when the field is absent/blank. */
function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/**
 * Accept a credit count as a non-negative integer string or a safe integer.
 * The official parser documents decimal strings, but the shipped CLI (0.1.13)
 * sends JSON numbers for `balances.*`. Garbage is still rejected, never coerced to 0.
 * @param {unknown} value
 * @returns {string | number | undefined}
 */
function creditCount(value) {
  if (typeof value === 'string' && CREDIT_COUNT_RE.test(value)) return value;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  return undefined;
}

/**
 * Query the OpenDesign wallet through the official `vela billing summary --format json`.
 * @param {any} record
 * @param {any} ctx
 */
export async function query(record, ctx) {
  const payload = record?.payload && typeof record.payload === 'object' ? record.payload : {};
  const run = resolveRunner(payload, ctx);

  let stdout;
  try {
    stdout = await run(['billing', 'summary', '--format', 'json'], {
      timeoutMs: SUMMARY_TIMEOUT_MS,
      signal: ctx?.signal,
    });
  } catch (err) {
    if (err instanceof BalanceError && err.code === 'OPENDESIGN_CLI_MISSING') throw err;
    throw classifyVelaFailure(err);
  }

  const text = typeof stdout === 'string' ? stdout.trim() : '';
  if (!text) {
    throw new BalanceError(
      'parse_error',
      'OPENDESIGN_SUMMARY_NOT_JSON',
      'vela billing summary 未返回内容',
      false,
    );
  }

  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BalanceError(
      'parse_error',
      'OPENDESIGN_SUMMARY_NOT_JSON',
      redact(`vela billing summary 返回的不是 JSON：${text.slice(0, 200)}`),
      false,
    );
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BalanceError(
      'parse_error',
      'OPENDESIGN_SUMMARY_NOT_JSON',
      'vela billing summary 返回的 JSON 不是对象',
      false,
    );
  }

  // Fail closed: the official parser defaults a missing balanceUsd to '0'.
  // Fabricating a zero balance would silently hide an upstream contract break.
  if (typeof raw.balanceUsd !== 'string' || !USD_BALANCE_RE.test(raw.balanceUsd)) {
    throw new BalanceError(
      'parse_error',
      'MISSING_BALANCE_USD',
      'vela billing summary 未返回合法的 balanceUsd 字段（余额不会按 0 处理）',
      false,
    );
  }

  const totalBalance = roundMoney(Number(raw.balanceUsd));
  if (totalBalance === undefined) {
    throw new BalanceError(
      'parse_error',
      'MISSING_BALANCE_USD',
      'vela billing summary 返回的 balanceUsd 无法解析为金额',
      false,
    );
  }

  // The official summary nests credit buckets under `balances`; tolerate a
  // flattened shape from older CLIs without inventing values for either.
  const balances = raw.balances && typeof raw.balances === 'object' && !Array.isArray(raw.balances)
    ? raw.balances
    : raw;

  const detail = {};
  const membershipTier = nonEmptyString(raw.membershipTier);
  if (membershipTier !== undefined) detail.membershipTier = membershipTier;
  const subscriptionStatus = nonEmptyString(raw.subscriptionStatus);
  if (subscriptionStatus !== undefined) detail.subscriptionStatus = subscriptionStatus;
  const totalAvailableCredits = creditCount(balances.totalAvailableCredits);
  if (totalAvailableCredits !== undefined) detail.totalAvailableCredits = totalAvailableCredits;
  const subscriptionCredits = creditCount(balances.subscriptionCredits);
  if (subscriptionCredits !== undefined) detail.subscriptionCredits = subscriptionCredits;
  const rechargeCredits = creditCount(balances.rechargeCredits);
  if (rechargeCredits !== undefined) detail.rechargeCredits = rechargeCredits;
  const creditsPerUsd = raw.creditsPerUsd;
  if (typeof creditsPerUsd === 'number' && Number.isFinite(creditsPerUsd) && creditsPerUsd > 0) {
    detail.creditsPerUsd = creditsPerUsd;
  }

  const result = {
    status: 'ok',
    currency: 'USD',
    totalBalance,
    detail,
  };

  // `vela billing summary` reports the account's own today consumption.
  // Prefer it over balance-delta estimation; fall back to estimation only when absent.
  const todayConsumed = typeof raw.todayConsumedUsd === 'string' && USD_BALANCE_RE.test(raw.todayConsumedUsd)
    ? roundMoney(Number(raw.todayConsumedUsd))
    : undefined;
  if (todayConsumed === undefined) {
    return { ...result, spendMode: 'balance-delta' };
  }
  return applySpend({ ...result, spendMode: 'native' }, {
    amount: todayConsumed,
    source: 'todayConsumedUsd (官方实时)',
  });
}
