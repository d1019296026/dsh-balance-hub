import assert from 'node:assert/strict';

import * as stepfun from '../host/adapters/stepfun.js';
import * as stepfunPlan from '../host/adapters/stepfun-plan.js';
import { BalanceError } from '../host/result.js';

const ctxBase = { timeoutMs: 10_000, maxBytes: 65536, signal: undefined };

/** Build a ctx whose fetchJson replays one fixed { status, json } response. */
function makeCtx(response) {
  const calls = [];
  return {
    ...ctxBase,
    calls,
    async fetchJson(url, options) {
      calls.push({ url, options });
      return response;
    },
  };
}

/** Assert a thrown value is a BalanceError with the expected status/code. */
async function expectBalanceError(fn, expectedStatus, expectedCode) {
  let thrown;
  try {
    await fn();
  } catch (err) {
    thrown = err;
  }
  assert.ok(thrown instanceof BalanceError, `expected BalanceError, got ${thrown}`);
  assert.equal(thrown.status, expectedStatus);
  if (expectedCode !== undefined) assert.equal(thrown.code, expectedCode);
  return thrown;
}

function runStepfunApiTests() {
  assert.equal(stepfun.meta.id, 'stepfun');
  assert.equal(stepfun.meta.label, '阶跃星辰 API');
  assert.equal(stepfun.meta.credKind, 'api-key');
  assert.deepEqual(stepfun.meta.supportedKinds, ['api-key']);
  assert.equal(stepfun.meta.defaultOrigin, 'https://api.stepfun.com');
  assert.deepEqual(stepfun.meta.hosts, ['api.stepfun.com']);
  assert.equal(stepfun.meta.spendMode, 'balance-delta');

  // ---- Happy path: balance maps to totalBalance, lifetime totals stay in detail only.
  const okJson = {
    object: 'account',
    type: 'prepaid',
    balance: 0.0,
    total_cash_balance: 0.0,
    total_voucher_balance: 26.0,
  };
  const ctx = makeCtx({ status: 200, json: okJson });
  const record = { key: 'sk-stepfun-test-key', env: {} };

  return (async () => {
    const result = await stepfun.query(record, ctx);
    assert.equal(result.status, 'ok');
    assert.equal(result.currency, 'CNY');
    assert.equal(result.totalBalance, 0);
    // Lifetime cumulative totals must NOT be exposed as current cash/grant balances.
    assert.equal(result.cashBalance, undefined);
    assert.equal(result.grantedBalance, undefined);
    assert.equal(result.detail.accountType, 'prepaid');
    assert.equal(result.detail.totalCashBalance, 0);
    assert.equal(result.detail.totalVoucherBalance, 26);

    assert.equal(ctx.calls.length, 1);
    assert.equal(ctx.calls[0].url, 'https://api.stepfun.com/v1/accounts');
    assert.equal(ctx.calls[0].options.method, 'GET');
    assert.equal(ctx.calls[0].options.headers.Authorization, 'Bearer sk-stepfun-test-key');
    assert.equal(ctx.calls[0].options.timeoutMs, ctxBase.timeoutMs);
    assert.equal(ctx.calls[0].options.maxBytes, ctxBase.maxBytes);

    // Non-zero balance rounds to two decimals.
    const rich = await stepfun.query(record, makeCtx({
      status: 200,
      json: { object: 'account', type: 'prepaid', balance: 12.345, total_cash_balance: 100, total_voucher_balance: 26 },
    }));
    assert.equal(rich.totalBalance, 12.35);
    assert.equal(rich.detail.totalCashBalance, 100);

    // ---- Missing / invalid balance throws parse_error.
    await expectBalanceError(
      () => stepfun.query(record, makeCtx({ status: 200, json: { object: 'account', type: 'prepaid' } })),
      'parse_error',
      'MISSING_BALANCE',
    );
    await expectBalanceError(
      () => stepfun.query(record, makeCtx({ status: 200, json: { object: 'account', type: 'prepaid', balance: 'abc' } })),
      'parse_error',
      'MISSING_BALANCE',
    );
    await expectBalanceError(
      () => stepfun.query(record, makeCtx({ status: 200, json: { object: 'account', type: 'prepaid', balance: null } })),
      'parse_error',
      'MISSING_BALANCE',
    );

    // Wrong/missing discriminator also fails closed.
    await expectBalanceError(
      () => stepfun.query(record, makeCtx({ status: 200, json: { object: 'list', balance: 1 } })),
      'parse_error',
      'UNEXPECTED_STEPFUN_OBJECT',
    );

    // ---- HTTP 401 maps to auth_failed.
    await expectBalanceError(
      () => stepfun.query(record, makeCtx({ status: 401, json: { error: { message: 'invalid api key' } } })),
      'auth_failed',
      'HTTP_401',
    );

    // ---- HTTP 500 maps to upstream_error and is retryable.
    const serverErr = await expectBalanceError(
      () => stepfun.query(record, makeCtx({ status: 500, json: { message: 'boom' } })),
      'upstream_error',
      'HTTP_500',
    );
    assert.equal(serverErr.retryable, true);
  })();
}

function runStepfunPlanTests() {
  assert.equal(stepfunPlan.meta.id, 'stepfun-plan');
  assert.equal(stepfunPlan.meta.label, '阶跃星辰 Step Plan');
  assert.equal(stepfunPlan.meta.credKind, 'api-key');
  assert.deepEqual(stepfunPlan.meta.supportedKinds, ['api-key']);
  assert.equal(stepfunPlan.meta.defaultOrigin, 'https://api.stepfun.com');
  assert.deepEqual(stepfunPlan.meta.hosts, ['api.stepfun.com']);
  assert.equal(stepfunPlan.meta.spendMode, 'none');

  const record = { key: 'sk-stepfun-plan-key', env: {} };
  const observedAtMs = 1767196800000;
  const expiresAtMs = 1769875200000;

  const fullUsage = {
    schema_version: 1,
    observed_at_ms: observedAtMs,
    scope: 'personal_account',
    account: { id: '123' },
    plan: {
      state: 'known',
      family: 'token',
      name: 'Token-Plus-月付-官方原价',
      subscription: { id: '123456', expires_at_ms: expiresAtMs },
    },
    quota: {
      state: 'known',
      allowed: true,
      reason: null,
      windows: [],
      credit_buckets: [
        {
          type: 'subscription',
          total: '1600000000',
          remaining: '983000000',
          used_percent: 38.5625,
          resets_at_ms: null,
          expires_at_ms: expiresAtMs,
        },
      ],
    },
  };

  return (async () => {
    const ctx = makeCtx({ status: 200, json: fullUsage });
    const result = await stepfunPlan.query(record, ctx);

    assert.equal(ctx.calls[0].url, 'https://api.stepfun.com/step_plan/v1/usage');
    assert.equal(ctx.calls[0].options.headers.Authorization, 'Bearer sk-stepfun-plan-key');

    assert.equal(result.status, 'ok');
    assert.equal(result.currency, 'credits');
    assert.equal(result.windows.length, 1);

    // 1.6e9 total - 983e6 remaining = 617e6 used; 38.5625% rounds to 38.56.
    const win = result.windows[0];
    assert.equal(win.label, '月池');
    assert.equal(win.used, 617_000_000);
    assert.equal(win.total, 1_600_000_000);
    assert.equal(win.usedPercent, 38.56);

    // Detail carries plan/credit metadata.
    assert.equal(result.detail.planType, 'Step Plan');
    assert.equal(result.detail.plan, 'Token-Plus-月付-官方原价');
    assert.equal(result.detail.planState, 'known');
    assert.equal(result.detail.family, 'token');
    assert.equal(result.detail.allowed, true);
    assert.equal(result.detail.expiresAt, expiresAtMs);
    assert.equal(result.detail.observedAt, observedAtMs);
    assert.ok(result.detail.window_月池.includes('38.56'), result.detail.window_月池);

    // ---- Multiple buckets preserve upstream order and map their labels.
    const multiUsage = {
      schema_version: 1,
      observed_at_ms: observedAtMs,
      plan: { state: 'known', family: 'token', name: 'Token-Pro', subscription: { expires_at_ms: expiresAtMs } },
      quota: {
        state: 'known',
        allowed: true,
        reason: null,
        credit_buckets: [
          { type: 'gift', total: '1000', remaining: '250', used_percent: 75, resets_at_ms: 1767300000000 },
          { type: 'subscription', total: '1000', remaining: '900', used_percent: 10, resets_at_ms: null },
          { type: 'bonus', total: '800', remaining: '800', used_percent: 0, resets_at_ms: null },
          { type: 'mystery', total: '500', remaining: '400', used_percent: 20, resets_at_ms: null },
        ],
      },
    };
    const multi = await stepfunPlan.query(record, makeCtx({ status: 200, json: multiUsage }));
    assert.equal(multi.status, 'ok');
    assert.deepEqual(multi.windows.map((w) => w.label), ['赠送', '月池', '加油包', 'mystery']);
    assert.deepEqual(multi.windows.map((w) => w.used), [750, 100, 0, 100]);
    assert.deepEqual(multi.windows.map((w) => w.total), [1000, 1000, 800, 500]);
    assert.deepEqual(multi.windows.map((w) => w.usedPercent), [75, 10, 0, 20]);
    assert.equal(multi.windows[0].resetAt, 1767300000000);

    // used_percent missing -> computed from total/remaining.
    const computed = await stepfunPlan.query(record, makeCtx({
      status: 200,
      json: {
        observed_at_ms: observedAtMs,
        plan: { state: 'known', family: 'token', name: 'Token-Lite' },
        quota: {
          state: 'known',
          allowed: true,
          reason: null,
          credit_buckets: [{ type: 'subscription', total: '1000', remaining: '250' }],
        },
      },
    }));
    assert.equal(computed.windows[0].used, 750);
    assert.equal(computed.windows[0].usedPercent, 75);

    // ---- Valid response with no known plan -> ok with empty windows (no throw).
    const notSubscribed = {
      schema_version: 1,
      observed_at_ms: observedAtMs,
      plan: { state: 'unknown' },
      quota: { state: 'unknown', allowed: false, reason: 'no_active_subscription', credit_buckets: [] },
    };
    const empty = await stepfunPlan.query(record, makeCtx({ status: 200, json: notSubscribed }));
    assert.equal(empty.status, 'ok');
    assert.equal(empty.currency, 'credits');
    assert.deepEqual(empty.windows, []);
    assert.equal(empty.detail.planType, 'Step Plan');
    assert.equal(empty.detail.planState, 'unknown');
    assert.equal(empty.detail.allowed, false);
    assert.equal(empty.detail.reason, 'no_active_subscription');

    // Known plan but quota unknown also yields empty windows without throwing.
    const quotaUnknown = {
      observed_at_ms: observedAtMs,
      plan: { state: 'known', family: 'token', name: 'Token-Plus' },
      quota: { state: 'unknown', allowed: false, reason: 'usage_unavailable' },
    };
    const empty2 = await stepfunPlan.query(record, makeCtx({ status: 200, json: quotaUnknown }));
    assert.equal(empty2.status, 'ok');
    assert.deepEqual(empty2.windows, []);
    assert.equal(empty2.detail.reason, 'usage_unavailable');

    // Zero-valued buckets still surface as a window.
    const zeroBucket = await stepfunPlan.query(record, makeCtx({
      status: 200,
      json: {
        observed_at_ms: observedAtMs,
        plan: { state: 'known', family: 'token', name: 'Token-Mini' },
        quota: { state: 'known', allowed: true, reason: null, credit_buckets: [{ type: 'subscription', total: '0', remaining: '0' }] },
      },
    }));
    assert.equal(zeroBucket.windows.length, 1);
    assert.equal(zeroBucket.windows[0].used, 0);
    assert.equal(zeroBucket.windows[0].total, 0);

    // Total below remaining never produces a negative "used".
    const overshoot = await stepfunPlan.query(record, makeCtx({
      status: 200,
      json: {
        observed_at_ms: observedAtMs,
        plan: { state: 'known', family: 'token', name: 'Token-Mini' },
        quota: { state: 'known', allowed: true, reason: null, credit_buckets: [{ type: 'bonus', total: '100', remaining: '150' }] },
      },
    }));
    assert.equal(overshoot.windows[0].used, 0);

    // ---- Malformed 200 payloads fail closed with parse_error.
    await expectBalanceError(
      () => stepfunPlan.query(record, makeCtx({ status: 200, json: { schema_version: 1 } })),
      'parse_error',
      'MISSING_QUOTA',
    );
    await expectBalanceError(
      () => stepfunPlan.query(record, makeCtx({ status: 200, json: { quota: null } })),
      'parse_error',
      'MISSING_QUOTA',
    );

    // ---- HTTP 401 maps to auth_failed.
    await expectBalanceError(
      () => stepfunPlan.query(record, makeCtx({ status: 401, json: { error: { message: 'invalid token' } } })),
      'auth_failed',
      'HTTP_401',
    );
    await expectBalanceError(
      () => stepfunPlan.query(record, makeCtx({ status: 403, json: { message: 'no step plan' } })),
      'forbidden',
      'HTTP_403',
    );
  })();
}

async function main() {
  await runStepfunApiTests();
  await runStepfunPlanTests();
  console.log('STEPFUN_ADAPTER_TESTS_PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
