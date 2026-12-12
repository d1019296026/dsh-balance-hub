import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ADAPTERS } from '../host/adapters/index.js';
import { describeAllCredentials, saveProviderCredential } from '../host/credentials.js';
import { createRegistry } from '../host/registry.js';

const dir = mkdtempSync(join(tmpdir(), 'balance-hub-od-'));

function makeCtx(store = new Map()) {
  return {
    store,
    credentials: {
      describeRecord: async (key) => {
        const rec = store.get(key);
        return rec ? { configured: true, kind: rec.kind, writable: true } : { configured: false, writable: true };
      },
      readRecord: async (key) => store.get(key) ?? null,
      modifyRecord: async (key, fn) => {
        store.set(key, await fn(store.get(key) ?? null));
      },
      deleteRecord: async (key) => store.delete(key),
    },
  };
}

// CLI discovery disabled => the wallet row must read as unconfigured, never as 0.
const config = {
  cacheTtlMs: 60_000,
  requestTimeoutMs: 5_000,
  maxResponseBytes: 65_536,
  disabledProviders: {},
  opendesignCliBin: '',
  spendSnapshotFilePath: join(dir, 'snapshots.json'),
};

try {
  // 1. No record + no CLI => unconfigured (fail closed, no fabricated balance).
  {
    const ctx = makeCtx();
    const registry = createRegistry({ ctx, config, adapters: ADAPTERS });
    const wallet = await registry.queryOne('opendesign', { force: true });
    assert.equal(wallet.status, 'unconfigured');
    assert.equal(wallet.totalBalance, undefined);
    const plan = await registry.queryOne('opendesign-plan', { force: true });
    assert.equal(plan.status, 'unconfigured');
  }

  // 2. A plan record without workspaceId is still unconfigured (id is required input).
  {
    const ctx = makeCtx(new Map([['balance-hub/opendesign-plan', { kind: 'grant', payload: { source: 'vela-cli' } }]]));
    const registry = createRegistry({ ctx, config, adapters: ADAPTERS });
    const plan = await registry.queryOne('opendesign-plan', { force: true });
    assert.equal(plan.status, 'unconfigured');
  }

  // 3. With a workspaceId the plan row reaches the adapter with that payload and source label.
  {
    const seen = [];
    const ctx = makeCtx(new Map([[
      'balance-hub/opendesign-plan',
      { kind: 'grant', payload: { source: 'vela-cli', workspaceId: 'ws-123' } },
    ]]));
    const adapters = {
      ...ADAPTERS,
      'opendesign-plan': {
        meta: ADAPTERS['opendesign-plan'].meta,
        query: async (record, adapterCtx) => {
          seen.push({ record, hasConfig: Boolean(adapterCtx.config) });
          return { status: 'ok', currency: 'credits', windows: [], detail: {} };
        },
      },
    };
    const registry = createRegistry({ ctx, config, adapters });
    const row = await registry.queryOne('opendesign-plan', { force: true });
    assert.equal(row.status, 'ok');
    assert.equal(row.source, 'vela-cli');
    assert.equal(seen.length, 1);
    assert.equal(seen[0].record.payload.workspaceId, 'ws-123');
    assert.equal(seen[0].hasConfig, true);
  }

  // 4. Credential save: plan row requires a workspace id; wallet row does not.
  {
    const ctx = makeCtx();
    await assert.rejects(
      () => saveProviderCredential(ctx, 'opendesign-plan', ADAPTERS['opendesign-plan'], { kind: 'grant' }),
      (e) => e.code === 'WORKSPACE_REQUIRED',
    );
    await saveProviderCredential(ctx, 'opendesign-plan', ADAPTERS['opendesign-plan'], {
      kind: 'grant',
      workspaceId: '  ws-abc  ',
      velaPath: '  C:\\vela.exe  ',
      modelId: 'step-5',
    });
    const saved = ctx.store.get('balance-hub/opendesign-plan');
    assert.equal(saved.kind, 'grant');
    assert.equal(saved.payload.source, 'vela-cli');
    assert.equal(saved.payload.workspaceId, 'ws-abc');
    assert.equal(saved.payload.velaPath, 'C:\\vela.exe');
    assert.equal(saved.payload.modelId, 'step-5');

    await saveProviderCredential(ctx, 'opendesign', ADAPTERS.opendesign, { kind: 'grant' });
    const walletSaved = ctx.store.get('balance-hub/opendesign');
    assert.equal(walletSaved.payload.source, 'vela-cli');
    assert.equal(walletSaved.payload.workspaceId, undefined);
  }

  // 5. describeAllCredentials reports the new rows and never claims auto-detection without a CLI.
  {
    const ctx = makeCtx();
    const rows = await describeAllCredentials(ctx, ADAPTERS, config);
    const wallet = rows.find((r) => r.id === 'opendesign');
    const plan = rows.find((r) => r.id === 'opendesign-plan');
    assert.ok(wallet && plan);
    assert.equal(wallet.configured, false);
    assert.equal(wallet.autoDetected, false);
    assert.equal(plan.configured, false);
    assert.equal(wallet.supportedKinds.includes('grant'), true);
  }

  console.log('OPENDESIGN_INTEGRATION_TESTS_PASSED');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
