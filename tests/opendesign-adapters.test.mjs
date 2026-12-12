import assert from 'node:assert/strict';

import * as opendesign from '../host/adapters/opendesign.js';
import * as opendesignPlan from '../host/adapters/opendesign-plan.js';
import { classifyVelaFailure } from '../host/adapters/opendesign-cli.js';
import { BalanceError } from '../host/result.js';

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

/**
 * Build a ctx whose runVela replays one fixed stdout (or throws one fixed error).
 * The recorded calls let each test assert the exact argv + budget.
 */
function makeCtx(outcome) {
  const calls = [];
  return {
    calls,
    config: {},
    signal: undefined,
    async runVela(args, options) {
      calls.push({ args, options });
      if (outcome instanceof Error) throw outcome;
      return outcome;
    },
  };
}

/** A CLI failure carrying stderr, shaped like the execFile rejection. */
function cliFailure(stderr, message = 'Command failed: vela') {
  const err = new Error(message);
  err.stderr = stderr;
  err.code = 1;
  return err;
}

function runWalletTests() {
  assert.equal(opendesign.meta.id, 'opendesign');
  assert.equal(opendesign.meta.label, 'OpenDesign 钱包');
  assert.equal(opendesign.meta.credKind, 'grant');
  assert.deepEqual(opendesign.meta.supportedKinds, ['grant']);
  assert.equal(opendesign.meta.defaultOrigin, 'https://amr-api.open-design.ai');
  assert.deepEqual(opendesign.meta.hosts, ['amr-api.open-design.ai']);
  assert.equal(opendesign.meta.spendMode, 'balance-delta');

  const record = { kind: 'grant', payload: {} };

  return (async () => {
    // ---- 1. Valid summary -> totalBalance, USD, detail fields.
    const summary = {
      balanceUsd: '12.34',
      membershipTier: 'pro',
      subscriptionStatus: 'active',
      creditsPerUsd: 100,
      balances: {
        totalAvailableCredits: '1234',
        subscriptionCredits: '1000',
        rechargeCredits: '234',
      },
    };
    const ctx = makeCtx(JSON.stringify(summary));
    const result = await opendesign.query(record, ctx);

    assert.equal(result.status, 'ok');
    assert.equal(result.currency, 'USD');
    assert.equal(result.totalBalance, 12.34);
    assert.equal(result.detail.membershipTier, 'pro');
    assert.equal(result.detail.subscriptionStatus, 'active');
    assert.equal(result.detail.totalAvailableCredits, '1234');
    assert.equal(result.detail.subscriptionCredits, '1000');
    assert.equal(result.detail.rechargeCredits, '234');
    assert.equal(result.detail.creditsPerUsd, 100);
    assert.equal(result.spendMode, 'balance-delta');
    assert.equal(result.todaySpend, undefined);

    // Exact official argv + budget, and the signal is forwarded.
    assert.deepEqual(ctx.calls[0].args, ['billing', 'summary', '--format', 'json']);
    assert.equal(ctx.calls[0].options.timeoutMs, 30_000);

    // Malformed optional detail fields are dropped, never coerced.
    const noisy = await opendesign.query(record, makeCtx(JSON.stringify({
      balanceUsd: '0',
      membershipTier: '   ',
      subscriptionStatus: 7,
      creditsPerUsd: 0,
      balances: { totalAvailableCredits: 'abc', subscriptionCredits: 12, rechargeCredits: '-5' },
    })));
    assert.equal(noisy.totalBalance, 0);
    assert.equal(noisy.detail.membershipTier, undefined);
    assert.equal(noisy.detail.subscriptionStatus, undefined);
    assert.equal(noisy.detail.totalAvailableCredits, undefined);
    assert.equal(noisy.detail.subscriptionCredits, 12);
    assert.equal(noisy.detail.rechargeCredits, undefined);
    assert.equal(noisy.detail.creditsPerUsd, undefined);

    // A flattened (older) summary shape still yields its credit buckets.
    const flat = await opendesign.query(record, makeCtx(JSON.stringify({
      balanceUsd: '5.00',
      totalAvailableCredits: '500',
    })));
    assert.equal(flat.totalBalance, 5);
    assert.equal(flat.detail.totalAvailableCredits, '500');

    // The shipped CLI sends numeric credit buckets; both shapes are accepted.
    const numeric = await opendesign.query(record, makeCtx(JSON.stringify({
      balanceUsd: '20.1000',
      creditsPerUsd: 10000,
      balances: { totalAvailableCredits: 201000, subscriptionCredits: 200000, rechargeCredits: 1000 },
    })));
    assert.equal(numeric.totalBalance, 20.1);
    assert.equal(numeric.detail.totalAvailableCredits, 201000);
    assert.equal(numeric.detail.subscriptionCredits, 200000);
    assert.equal(numeric.detail.rechargeCredits, 1000);

    // Native today consumption wins over balance-delta estimation.
    const native = await opendesign.query(record, makeCtx(JSON.stringify({
      balanceUsd: '20.1000',
      todayConsumedUsd: '1.2500',
    })));
    assert.equal(native.todaySpend, 1.25);
    assert.equal(native.spendMode, 'native');
    assert.equal(native.detail.todaySpendSource, 'todayConsumedUsd (官方实时)');

    // Absent or malformed today consumption falls back to same-day estimation.
    const fallback = await opendesign.query(record, makeCtx(JSON.stringify({
      balanceUsd: '20.1000',
      todayConsumedUsd: 'abc',
    })));
    assert.equal(fallback.todaySpend, undefined);
    assert.equal(fallback.spendMode, 'balance-delta');

    // ---- 2. Missing / malformed balanceUsd -> parse_error, never 0.
    for (const bad of [
      {},
      { balanceUsd: null },
      { balanceUsd: 12.34 },
      { balanceUsd: 'abc' },
      { balanceUsd: '' },
      { balanceUsd: '1.2.3' },
      { balanceUsd: '1e5' },
    ]) {
      const err = await expectBalanceError(
        () => opendesign.query(record, makeCtx(JSON.stringify(bad))),
        'parse_error',
        'MISSING_BALANCE_USD',
      );
      // The deliberate difference from official code: no fabricated zero.
      assert.equal(err.status, 'parse_error');
      assert.ok(!err.message.includes('0.00'), err.message);
    }

    // ---- 3. Non-JSON stdout -> parse_error.
    await expectBalanceError(
      () => opendesign.query(record, makeCtx('vela: logged in\nnot json at all')),
      'parse_error',
      'OPENDESIGN_SUMMARY_NOT_JSON',
    );
    await expectBalanceError(
      () => opendesign.query(record, makeCtx('   ')),
      'parse_error',
      'OPENDESIGN_SUMMARY_NOT_JSON',
    );
    // Valid JSON that is not an object also fails closed.
    await expectBalanceError(
      () => opendesign.query(record, makeCtx('[1,2,3]')),
      'parse_error',
      'OPENDESIGN_SUMMARY_NOT_JSON',
    );

    // ---- 4. CLI failure with 401 in stderr -> auth_failed.
    await expectBalanceError(
      () => opendesign.query(record, makeCtx(cliFailure('billing summary: API request failed with status 401: unauthenticated'))),
      'auth_failed',
      'OPENDESIGN_AUTH_REQUIRED',
    );
    // The revoked-workspace code path is auth too.
    await expectBalanceError(
      () => opendesign.query(record, makeCtx(cliFailure('workspace_access_revoked'))),
      'auth_failed',
      'OPENDESIGN_AUTH_REQUIRED',
    );

    // ---- 5. Unknown subcommand stderr -> unsupported / OPENDESIGN_CLI_TOO_OLD.
    await expectBalanceError(
      () => opendesign.query(record, makeCtx(cliFailure('unknown command "summary" for "vela billing"'))),
      'unsupported',
      'OPENDESIGN_CLI_TOO_OLD',
    );
    // A generic CLI failure stays upstream_error and retryable, with a redacted message.
    const upstream = await expectBalanceError(
      () => opendesign.query(record, makeCtx(cliFailure('connect ECONNRESET sk-abcdef1234567890abcdef'))),
      'upstream_error',
      'OPENDESIGN_CLI_FAILED',
    );
    assert.equal(upstream.retryable, true);
    assert.ok(!upstream.message.includes('sk-abcdef1234567890abcdef'), upstream.message);

    // ---- 6. No ctx.runVela and no CLI present -> unsupported / OPENDESIGN_CLI_MISSING.
    await expectBalanceError(
      () => opendesign.query({ kind: 'grant', payload: {} }, { config: { opendesignCliBin: '' }, signal: undefined }),
      'unsupported',
      'OPENDESIGN_CLI_MISSING',
    );
  })();
}

function runPlanTests() {
  assert.equal(opendesignPlan.meta.id, 'opendesign-plan');
  assert.equal(opendesignPlan.meta.label, 'OpenDesign Coding Plan');
  assert.equal(opendesignPlan.meta.credKind, 'grant');
  assert.deepEqual(opendesignPlan.meta.supportedKinds, ['grant']);
  assert.equal(opendesignPlan.meta.defaultOrigin, 'https://amr-api.open-design.ai');
  assert.deepEqual(opendesignPlan.meta.hosts, ['amr-api.open-design.ai']);
  assert.equal(opendesignPlan.meta.spendMode, 'none');

  const generatedAt = '2026-12-12T00:00:00.000Z';

  /** Build one valid official preflight payload; overrides are shallow-merged. */
  function makePreflight(overrides = {}) {
    return {
      schemaVersion: 1,
      workspaceId: 'ws-1',
      workspaceMemberId: 'wm-1',
      generatedAt,
      balanceUsd: '3.50',
      funding: 'coding_plan',
      modelCovered: true,
      codingPlan: {
        workspaceId: 'ws-1',
        generatedAt,
        eligible: true,
        tier: 'pro',
        windows: [
          {
            policyId: 'policy-5h',
            durationSeconds: 18_000,
            resetMode: 'activity_triggered',
            usedCredits: '250',
            remainingCredits: '750',
            limitCredits: '1000',
            windowStart: '2026-12-12T00:00:00.000Z',
            resetsAt: '2026-12-12T05:00:00.000Z',
          },
          {
            policyId: 'policy-7d',
            durationSeconds: 604_800,
            resetMode: 'anchored_recurring',
            usedCredits: '1000',
            remainingCredits: '4000',
            limitCredits: '5000',
            windowStart: null,
            resetsAt: '2026-12-19T00:00:00.000Z',
          },
        ],
      },
      ...overrides,
    };
  }

  const record = { kind: 'grant', payload: { workspaceId: 'ws-1' } };

  return (async () => {
    // ---- 7. Valid preflight -> 5h / 7d labels, percent, resetAt, order preserved.
    const ctx = makeCtx(JSON.stringify(makePreflight()));
    const result = await opendesignPlan.query(record, ctx);

    assert.equal(result.status, 'ok');
    assert.equal(result.currency, 'credits');
    assert.equal(result.windows.length, 2);
    assert.deepEqual(ctx.calls[0].args, [
      'billing', 'preflight', '--workspace-id', 'ws-1', '--format', 'json',
    ]);
    assert.equal(ctx.calls[0].options.timeoutMs, 60_000);

    assert.deepEqual(result.windows[0], {
      label: '5h',
      used: 250,
      total: 1000,
      usedPercent: 25,
      resetAt: Date.parse('2026-12-12T05:00:00.000Z'),
    });
    assert.deepEqual(result.windows[1], {
      label: '7d',
      used: 1000,
      total: 5000,
      usedPercent: 20,
      resetAt: Date.parse('2026-12-19T00:00:00.000Z'),
    });

    assert.equal(result.detail.planType, 'OpenDesign Coding Plan');
    assert.equal(result.detail.tier, 'pro');
    assert.equal(result.detail.eligible, true);
    assert.equal(result.detail.funding, 'coding_plan');
    assert.equal(result.detail.workspaceId, 'ws-1');
    assert.equal(result.detail.generatedAt, generatedAt);
    assert.ok(result.detail.window_5h.includes('25'), result.detail.window_5h);

    // --model is appended only for a non-empty modelId.
    const withModel = makeCtx(JSON.stringify(makePreflight()));
    await opendesignPlan.query({ kind: 'grant', payload: { workspaceId: 'ws-1', modelId: 'gpt-5.4' } }, withModel);
    assert.deepEqual(withModel.calls[0].args, [
      'billing', 'preflight', '--workspace-id', 'ws-1', '--format', 'json', '--model', 'gpt-5.4',
    ]);
    const blankModel = makeCtx(JSON.stringify(makePreflight()));
    await opendesignPlan.query({ kind: 'grant', payload: { workspaceId: 'ws-1', modelId: '   ' } }, blankModel);
    assert.ok(!blankModel.calls[0].args.includes('--model'));

    // Unmapped durations fall back to an hour-based label; resetAt is dropped when unparseable.
    const odd = makeCtx(JSON.stringify(makePreflight({
      codingPlan: {
        workspaceId: 'ws-1',
        generatedAt,
        eligible: true,
        tier: null,
        windows: [{
          policyId: 'p',
          durationSeconds: 3600,
          resetMode: 'anchored_recurring',
          usedCredits: '0',
          remainingCredits: '10',
          limitCredits: '10',
          windowStart: null,
          resetsAt: null,
        }],
      },
    })));
    const oddResult = await opendesignPlan.query(record, odd);
    assert.equal(oddResult.windows[0].label, '1h');
    assert.equal(oddResult.windows[0].usedPercent, 0);
    assert.equal(oddResult.windows[0].resetAt, undefined);
    assert.equal(oddResult.detail.tier, undefined);

    // The shipped CLI (0.1.13) sends numeric credit counts; accept them.
    const numericWindows = makeCtx(JSON.stringify(makePreflight({
      codingPlan: {
        workspaceId: 'ws-1',
        generatedAt,
        eligible: true,
        tier: 'plus',
        windows: [{
          policyId: 'model_limit_policy_x',
          durationSeconds: 604_800,
          resetMode: 'anchored_recurring',
          usedCredits: 63715,
          remainingCredits: 136285,
          limitCredits: 200000,
          windowStart: '2026-12-12T03:55:57Z',
          resetsAt: '2026-12-19T03:55:57Z',
        }],
      },
    })));
    const numericResult = await opendesignPlan.query(record, numericWindows);
    assert.equal(numericResult.windows.length, 1);
    assert.equal(numericResult.windows[0].label, '7d');
    assert.equal(numericResult.windows[0].used, 63715);
    assert.equal(numericResult.windows[0].total, 200000);
    assert.equal(numericResult.windows[0].usedPercent, 31.86);

    // Numeric garbage is still rejected instead of being coerced to 0.
    for (const bad of [-1, 1.5, Number.NaN]) {
      await expectBalanceError(
        () => opendesignPlan.query(record, makeCtx(JSON.stringify(makePreflight({
          codingPlan: {
            workspaceId: 'ws-1',
            generatedAt,
            eligible: true,
            tier: 'plus',
            windows: [{
              policyId: 'p',
              durationSeconds: 18_000,
              resetMode: 'activity_triggered',
              usedCredits: 0,
              remainingCredits: 10,
              limitCredits: bad,
              windowStart: null,
              resetsAt: null,
            }],
          },
        })))),
        'parse_error',
        'OPENDESIGN_PREFLIGHT_INVALID',
      );
    }

    // ---- 8. workspaceId mismatch -> parse_error.
    await expectBalanceError(
      () => opendesignPlan.query(record, makeCtx(JSON.stringify(makePreflight({ workspaceId: 'ws-2' })))),
      'parse_error',
      'OPENDESIGN_PREFLIGHT_INVALID',
    );
    // A nested codingPlan.workspaceId mismatch is caught too.
    await expectBalanceError(
      () => opendesignPlan.query(record, makeCtx(JSON.stringify(makePreflight({
        codingPlan: {
          workspaceId: 'ws-2',
          generatedAt,
          eligible: true,
          tier: 'pro',
          windows: [{
            policyId: 'p', durationSeconds: 18_000, resetMode: 'activity_triggered',
            usedCredits: '1', remainingCredits: '9', limitCredits: '10',
            windowStart: null, resetsAt: null,
          }],
        },
      })))),
      'parse_error',
      'OPENDESIGN_PREFLIGHT_INVALID',
    );

    // ---- 9. funding: 'coding_plan' with empty windows -> parse_error (never synthesized).
    await expectBalanceError(
      () => opendesignPlan.query(record, makeCtx(JSON.stringify(makePreflight({
        codingPlan: { workspaceId: 'ws-1', generatedAt, eligible: true, tier: 'pro', windows: [] },
      })))),
      'parse_error',
      'OPENDESIGN_PREFLIGHT_INVALID',
    );

    // ---- 10. window with remainingCredits > limitCredits -> parse_error.
    await expectBalanceError(
      () => opendesignPlan.query(record, makeCtx(JSON.stringify(makePreflight({
        codingPlan: {
          workspaceId: 'ws-1',
          generatedAt,
          eligible: true,
          tier: 'pro',
          windows: [{
            policyId: 'p', durationSeconds: 18_000, resetMode: 'activity_triggered',
            usedCredits: '0', remainingCredits: '2000', limitCredits: '1000',
            windowStart: null, resetsAt: null,
          }],
        },
      })))),
      'parse_error',
      'OPENDESIGN_PREFLIGHT_INVALID',
    );
    // limitCredits of 0 is rejected as well (BigInt(limit) > 0n).
    await expectBalanceError(
      () => opendesignPlan.query(record, makeCtx(JSON.stringify(makePreflight({
        codingPlan: {
          workspaceId: 'ws-1',
          generatedAt,
          eligible: true,
          tier: 'pro',
          windows: [{
            policyId: 'p', durationSeconds: 18_000, resetMode: 'activity_triggered',
            usedCredits: '0', remainingCredits: '0', limitCredits: '0',
            windowStart: null, resetsAt: null,
          }],
        },
      })))),
      'parse_error',
      'OPENDESIGN_PREFLIGHT_INVALID',
    );

    // ---- 11. funding: 'wallet', eligible: false, empty windows -> ok with no windows.
    const walletFunding = makeCtx(JSON.stringify(makePreflight({
      funding: 'wallet',
      fundingCheck: 'available',
      modelCovered: false,
      codingPlan: { workspaceId: 'ws-1', generatedAt, eligible: false, tier: 'go', windows: [] },
    })));
    const walletResult = await opendesignPlan.query(record, walletFunding);
    assert.equal(walletResult.status, 'ok');
    assert.equal(walletResult.currency, 'credits');
    assert.deepEqual(walletResult.windows, []);
    assert.equal(walletResult.detail.eligible, false);
    assert.equal(walletResult.detail.funding, 'wallet');
    assert.equal(walletResult.detail.fundingCheck, 'available');
    assert.equal(walletResult.detail.modelCovered, false);
    assert.equal(walletResult.detail.tier, 'go');

    // ---- 12. Missing workspace id -> unsupported / OPENDESIGN_WORKSPACE_REQUIRED.
    // `vela team-projects list` is workspace-scoped, so there is no discovery path.
    const noWorkspace = makeCtx('{}');
    await expectBalanceError(
      () => opendesignPlan.query({ kind: 'grant', payload: {} }, noWorkspace),
      'unsupported',
      'OPENDESIGN_WORKSPACE_REQUIRED',
    );
    assert.equal(noWorkspace.calls.length, 0, 'must not invoke the CLI without a workspace id');
    // Whitespace-only ids are treated as absent.
    await expectBalanceError(
      () => opendesignPlan.query({ kind: 'grant', payload: { workspaceId: '   ' } }, makeCtx('{}')),
      'unsupported',
      'OPENDESIGN_WORKSPACE_REQUIRED',
    );

    // Other invalid preflight shapes fail closed rather than being repaired.
    for (const bad of [
      makePreflight({ schemaVersion: 2 }),
      makePreflight({ funding: 'unknown' }),
      makePreflight({ fundingCheck: 'maybe' }),
      makePreflight({ balanceUsd: 3.5 }),
      makePreflight({ workspaceMemberId: '  ' }),
      makePreflight({ generatedAt: 'not-a-date' }),
      makePreflight({ codingPlan: undefined }),
    ]) {
      await expectBalanceError(
        () => opendesignPlan.query(record, makeCtx(JSON.stringify(bad))),
        'parse_error',
        'OPENDESIGN_PREFLIGHT_INVALID',
      );
    }
    await expectBalanceError(
      () => opendesignPlan.query(record, makeCtx('not json')),
      'parse_error',
      'OPENDESIGN_PREFLIGHT_INVALID',
    );

    // CLI failures are classified: auth, too-old, upstream.
    await expectBalanceError(
      () => opendesignPlan.query(record, makeCtx(cliFailure('API request failed with status 403: forbidden'))),
      'auth_failed',
      'OPENDESIGN_AUTH_REQUIRED',
    );
    await expectBalanceError(
      () => opendesignPlan.query(record, makeCtx(cliFailure('unknown subcommand "preflight"'))),
      'unsupported',
      'OPENDESIGN_CLI_TOO_OLD',
    );
    const upstream = await expectBalanceError(
      () => opendesignPlan.query(record, makeCtx(cliFailure('socket hang up'))),
      'upstream_error',
      'OPENDESIGN_CLI_FAILED',
    );
    assert.equal(upstream.retryable, true);

    // No runner and no CLI -> the shared missing-CLI error.
    await expectBalanceError(
      () => opendesignPlan.query({ kind: 'grant', payload: { workspaceId: 'ws-1' } }, { config: { opendesignCliBin: '' } }),
      'unsupported',
      'OPENDESIGN_CLI_MISSING',
    );
  })();
}

function runClassifierTests() {
  // The classifier is exported for both adapters; pin its mapping directly.
  assert.equal(
    classifyVelaFailure(cliFailure('API request failed with status 401')).code,
    'OPENDESIGN_AUTH_REQUIRED',
  );
  assert.equal(
    classifyVelaFailure(cliFailure('auth_required')).code,
    'OPENDESIGN_AUTH_REQUIRED',
  );
  assert.equal(
    classifyVelaFailure(cliFailure('no such command "billing"')).code,
    'OPENDESIGN_CLI_TOO_OLD',
  );
  assert.equal(
    classifyVelaFailure(cliFailure('Usage:\n  vela billing [command]')).code,
    'OPENDESIGN_CLI_TOO_OLD',
  );
  const generic = classifyVelaFailure(cliFailure('boom'));
  assert.equal(generic.code, 'OPENDESIGN_CLI_FAILED');
  assert.equal(generic.status, 'upstream_error');
  assert.equal(generic.retryable, true);
}

async function main() {
  await runWalletTests();
  await runPlanTests();
  runClassifierTests();
  console.log('OPENDESIGN_ADAPTER_TESTS_PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
