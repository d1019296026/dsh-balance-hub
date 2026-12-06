import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createSpendSnapshotStore } from '../host/spend-snapshots.js';

const dir = mkdtempSync(join(tmpdir(), 'balance-hub-spend-'));
const filePath = join(dir, 'snapshots.json');
const config = { spendSnapshotFilePath: filePath };
const dayOne = Date.parse('2026-12-06T02:00:00.000Z');
const dayOneLater = Date.parse('2026-12-06T04:00:00.000Z');
const dayTwo = Date.parse('2026-12-06T16:00:00.000Z');

function result(balance, currency = 'CNY') {
  return { status: 'ok', currency, totalBalance: balance, detail: {} };
}

function observe(store, balance, now, key = 'sk-test-secret-1234567890', currency = 'CNY', spendMode = 'balance-delta') {
  return store.observe('deepseek', { kind: 'api-key', key }, result(balance, currency), { now, spendMode });
}

try {
  // First sample is a baseline only; second and third samples accumulate same-day deltas.
  const store = createSpendSnapshotStore({ config });
  const first = observe(store, 100, dayOne);
  assert.equal(first.todaySpend, undefined);
  assert.equal(first.detail.todaySpendSamples, 1);
  assert.match(first.detail.todaySpendNote, /首次快照/);

  const second = observe(store, 97.25, dayOneLater);
  assert.equal(second.todaySpend, 2.75);
  assert.equal(second.detail.todaySpendSamples, 2);
  assert.equal(second.detail.todaySpendPreviousBalance, 100);

  const third = observe(store, 96.1, dayOneLater + 60_000);
  assert.equal(third.todaySpend, 3.9);
  assert.equal(third.detail.todaySpendSamples, 3);

  // A new Shanghai day never subtracts the previous day's balance.
  const nextDay = observe(store, 80, dayTwo);
  assert.equal(nextDay.todaySpend, undefined);
  assert.equal(nextDay.detail.todaySpendSamples, 1);
  assert.match(nextDay.detail.todaySpendNote, /首次快照/);

  // Balance increases are not negative spend; reset the baseline and remain honest.
  const resetStore = createSpendSnapshotStore({ config: { spendSnapshotFilePath: join(dir, 'reset.json') } });
  observe(resetStore, 100, dayOne);
  assert.equal(observe(resetStore, 90, dayOneLater).todaySpend, 10);
  const increased = observe(resetStore, 95, dayOneLater + 60_000);
  assert.equal(increased.todaySpend, undefined);
  assert.match(increased.detail.todaySpendNote, /余额较上次增加/);
  assert.equal(observe(resetStore, 94, dayOneLater + 120_000).todaySpend, 1);

  // Different credential identity or currency starts a fresh baseline.
  const identityStore = createSpendSnapshotStore({ config: { spendSnapshotFilePath: join(dir, 'identity.json') } });
  observe(identityStore, 100, dayOne, 'sk-account-a');
  const switched = observe(identityStore, 50, dayOneLater, 'sk-account-b');
  assert.equal(switched.todaySpend, undefined);
  assert.equal(switched.detail.todaySpendSamples, 1);

  const currencyStore = createSpendSnapshotStore({ config: { spendSnapshotFilePath: join(dir, 'currency.json') } });
  observe(currencyStore, 100, dayOne, 'sk-account-a', 'CNY');
  const switchedCurrency = observe(currencyStore, 50, dayOneLater, 'sk-account-a', 'USD');
  assert.equal(switchedCurrency.todaySpend, undefined);
  assert.equal(switchedCurrency.detail.todaySpendSamples, 1);

  // Snapshots survive store recreation (DSH restart) without storing raw secrets.
  const persisted = createSpendSnapshotStore({ config });
  const afterRestart = observe(persisted, 79, dayTwo + 60_000);
  assert.equal(afterRestart.todaySpend, 1);
  const raw = readFileSync(filePath, 'utf8');
  assert.ok(!raw.includes('sk-test-secret-1234567890'));
  assert.match(raw, /"fingerprint": "[a-f0-9]{64}"/);

  // Native-spend and non-money rows are ignored.
  const native = observe(store, 1, dayTwo + 120_000, 'sk-test-secret-1234567890', 'CNY', 'native');
  assert.equal(native.todaySpend, undefined);
  assert.equal(native.detail.todaySpendSource, undefined);
  const credits = observe(store, 1, dayTwo + 120_000, 'sk-test-secret-1234567890', 'credits');
  assert.equal(credits.detail.todaySpendSource, undefined);

  // Corrupt snapshot files degrade to a fresh baseline.
  writeFileSync(join(dir, 'corrupt.json'), '{not json', 'utf8');
  const corrupt = createSpendSnapshotStore({ config: { spendSnapshotFilePath: join(dir, 'corrupt.json') } });
  assert.equal(observe(corrupt, 12, dayOne).todaySpend, undefined);

  console.log('SPEND_SNAPSHOT_TESTS_PASSED');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
