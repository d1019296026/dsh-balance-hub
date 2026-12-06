import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createRegistry } from '../host/registry.js';

const dir = mkdtempSync(join(tmpdir(), 'balance-hub-registry-'));
const config = {
  cacheTtlMs: 60_000,
  requestTimeoutMs: 5_000,
  maxResponseBytes: 65_536,
  disabledProviders: {},
  spendSnapshotFilePath: join(dir, 'snapshots.json'),
};
const record = { kind: 'api-key', key: 'sk-registry-test-1234567890' };
const ctx = {
  credentials: {
    readRecord: async () => record,
  },
};
let calls = 0;
let balance = 100;
const adapter = {
  meta: { id: 'deepseek', label: 'DeepSeek', spendMode: 'balance-delta' },
  query: async () => {
    calls += 1;
    return { status: 'ok', currency: 'CNY', totalBalance: balance, detail: {} };
  },
};

try {
  const registry = createRegistry({ ctx, config, adapters: { deepseek: adapter } });
  const first = await registry.queryOne('deepseek', { force: true });
  assert.equal(first.todaySpend, undefined);
  assert.equal(first.detail.todaySpendSamples, 1);
  assert.equal(calls, 1);

  balance = 97.5;
  const second = await registry.queryOne('deepseek', { force: true });
  assert.equal(second.todaySpend, 2.5);
  assert.equal(second.detail.todaySpendSamples, 2);
  assert.equal(calls, 2);

  // A cache hit is not a new balance sample.
  balance = 90;
  const cached = await registry.queryOne('deepseek');
  assert.equal(cached.todaySpend, 2.5);
  assert.equal(cached.detail.todaySpendSamples, 2);
  assert.equal(calls, 2);

  // Forced refresh after invalidation records the next fresh sample.
  registry.invalidate('deepseek');
  const third = await registry.queryOne('deepseek', { force: true });
  assert.equal(third.todaySpend, 10);
  assert.equal(third.detail.todaySpendSamples, 3);
  assert.equal(calls, 3);

  // A recreated registry (restart) resumes the same-day snapshot.
  balance = 88;
  const restarted = createRegistry({ ctx, config, adapters: { deepseek: adapter } });
  const afterRestart = await restarted.queryOne('deepseek', { force: true });
  assert.equal(afterRestart.todaySpend, 12);
  assert.equal(afterRestart.detail.todaySpendSamples, 4);

  // Credential changes clear the baseline before the verification query.
  restarted.resetSpendSnapshot('deepseek');
  balance = 88;
  const afterReset = await restarted.queryOne('deepseek', { force: true });
  assert.equal(afterReset.todaySpend, undefined);
  assert.equal(afterReset.detail.todaySpendSamples, 1);

  console.log('REGISTRY_SPEND_TESTS_PASSED');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
