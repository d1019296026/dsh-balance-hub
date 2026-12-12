import { hasOfficialAgyCli } from './adapters/antigravity.js';
import { hasOfficialVelaCli } from './adapters/opendesign-cli.js';
import { PROVIDER_ORDER } from './providers.js';
import { describeAllCredentials, readProviderCredential } from './credentials.js';
import { fetchJson } from './http.js';
import { BalanceError, redact, summarize } from './result.js';
import { aliyunRpcUrl } from './sign/aliyun-rpc.js';
import { createSpendSnapshotStore } from './spend-snapshots.js';
import { tc3Sign } from './sign/tc3.js';
import { volcSign } from './sign/volc.js';

/**
 * Create the shared query registry with bounded caching and per-provider inflight coalescing.
 * @param {{ ctx: any, config: any, adapters: Record<string, any>, preferences?: ReturnType<import('./preferences.js').createPreferences> }} opts
 */
export function createRegistry({ ctx, config, adapters, preferences }) {
  const cache = new Map();
  const inflight = new Map();
  const spendSnapshots = createSpendSnapshotStore({ config });
  let revision = 0;
  let scheduleProvider = null;

  function currentSchedule() {
    return typeof scheduleProvider === 'function' ? scheduleProvider() : undefined;
  }

  function isProviderDisabled(id) {
    if (preferences && typeof preferences.isDisabled === 'function') {
      return preferences.isDisabled(id);
    }
    return Boolean(config.disabledProviders?.[id]);
  }

  function disabledRow(id, fetchedAt = 0) {
    return {
      provider: id,
      label: adapters[id]?.meta?.label ?? id,
      enabled: false,
      status: 'unsupported',
      fetchedAt,
      error: { code: 'DISABLED', message: 'Query disabled', retryable: false },
    };
  }

  function baseRow(id) {
    const adapter = adapters[id];
    return {
      provider: id,
      label: adapter?.meta?.label ?? id,
      enabled: !isProviderDisabled(id),
      fetchedAt: Date.now(),
    };
  }

  function hasUsableSecret(id, record) {
    if (id === 'antigravity') {
      if (record?.kind === 'grant' && record.payload && typeof record.payload === 'object') return true;
      return hasOfficialAgyCli(undefined, config);
    }
    if (id === 'opendesign') {
      if (record?.kind === 'grant' && record.payload && typeof record.payload === 'object') return true;
      return hasOfficialVelaCli(undefined, config);
    }
    if (id === 'opendesign-plan') {
      // The plan row needs an explicit workspace id; the official CLI cannot enumerate it.
      const payload = record?.kind === 'grant' && record.payload && typeof record.payload === 'object' ? record.payload : undefined;
      return Boolean(payload && typeof payload.workspaceId === 'string' && payload.workspaceId.trim());
    }
    if (!record) return false;
    if (record.kind === 'api-key') return Boolean(typeof record.key === 'string' && record.key.trim());
    if (record.kind === 'grant') {
      const p = record.payload;
      return Boolean(p && typeof p === 'object' && typeof p.accessKey === 'string' && p.accessKey.trim() && typeof p.secretKey === 'string' && p.secretKey.trim());
    }
    return false;
  }

  async function describeCredentials() {
    const list = await describeAllCredentials(ctx, adapters, config);
    return list.map((item) => ({
      ...item,
      enabled: !isProviderDisabled(item.id),
    }));
  }

  /**
   * Read the current cached state without triggering any outbound network requests.
   */
  async function getStateSnapshot() {
    const configured = await describeCredentials();
    const configuredById = Object.fromEntries(configured.map((item) => [item.id, item]));
    const providers = PROVIDER_ORDER.map((id) => {
      if (isProviderDisabled(id)) {
        return disabledRow(id, 0);
      }
      const cfg = configuredById[id];
      if (!cfg?.configured) {
        return {
          provider: id,
          label: adapters[id].meta.label,
          enabled: true,
          status: 'unconfigured',
          fetchedAt: 0,
        };
      }
      const hit = cache.get(id);
      if (hit) return { ...hit.result, enabled: true };
      return {
        provider: id,
        label: adapters[id].meta.label,
        enabled: true,
        status: 'unconfigured',
        fetchedAt: 0,
        source: id === 'antigravity' ? 'agy-cli' : id === 'opendesign' || id === 'opendesign-plan' ? 'vela-cli' : cfg.kind === 'api-key' ? 'api-key' : 'cloud-aksk',
      };
    });

    const schedule = currentSchedule();
    const prefsState = preferences && typeof preferences.getState === 'function' ? preferences.getState() : undefined;
    return {
      revision,
      fetchedAt: Date.now(),
      providers,
      configured,
      summary: summarize(providers),
      thresholds: {
        warnBalanceThreshold: config.warnBalanceThreshold,
        lowBalanceThreshold: config.lowBalanceThreshold,
      },
      ...(schedule ? { schedule } : {}),
      ...(prefsState ? { preferences: prefsState } : {}),
    };
  }

  /**
   * Query a single provider, serving from cache unless expired or invalidated.
   * @param {string} id
   * @param {{ signal?: AbortSignal, force?: boolean }} [options]
   */
  async function queryOne(id, { signal, force = false } = {}) {
    const adapter = adapters[id];
    if (!adapter) {
      throw new BalanceError('unsupported', 'UNKNOWN_PROVIDER', `Unknown provider "${id}"`, false);
    }
    if (isProviderDisabled(id)) {
      return disabledRow(id, Date.now());
    }

    if (!force) {
      const hit = cache.get(id);
      if (hit && Date.now() - hit.fetchedAt < config.cacheTtlMs) {
        return hit.result;
      }
    }

    if (inflight.has(id)) {
      return inflight.get(id);
    }

    const promise = (async () => {
      const startedAt = Date.now();
      const record = await readProviderCredential(ctx, id);
      if (!hasUsableSecret(id, record)) {
        const unconfigured = {
          ...baseRow(id),
          status: 'unconfigured',
        };
        cache.set(id, { result: unconfigured, fetchedAt: unconfigured.fetchedAt });
        return unconfigured;
      }

      const isVelaRow = id === 'opendesign' || id === 'opendesign-plan';
      const effectiveRecord = record ?? { kind: 'grant', payload: { source: isVelaRow ? 'vela-cli' : 'agy-cli' } };
      let outcome;
      try {
        outcome = await adapter.query(effectiveRecord, {
          signal,
          force,
          config,
          timeoutMs: config.requestTimeoutMs,
          maxBytes: config.maxResponseBytes,
          fetchJson,
          sign: { tc3Sign, volcSign, aliyunRpcUrl },
        });
      } catch (err) {
        const status = err instanceof BalanceError ? err.status : 'upstream_error';
        const code = err instanceof BalanceError ? err.code : 'UNKNOWN';
        const retryable = err instanceof BalanceError ? err.retryable : true;
        outcome = {
          status,
          error: {
            code,
            message: redact(err?.message || 'Query failed'),
            retryable,
          },
        };
      }

      if (isProviderDisabled(id)) {
        return disabledRow(id, Date.now());
      }

      const finalResult = spendSnapshots.observe(id, effectiveRecord, {
        ...outcome,
        provider: id,
        label: adapter.meta.label,
        enabled: true,
        fetchedAt: Date.now(),
        latencyMs: Date.now() - startedAt,
        source: id === 'antigravity' ? 'agy-cli' : isVelaRow ? 'vela-cli' : effectiveRecord.kind === 'api-key' ? 'api-key' : 'cloud-aksk',
      }, {
        spendMode: outcome.spendMode ?? adapter.meta.spendMode,
      });

      if (finalResult.status === 'ok' || finalResult.status === 'unconfigured') {
        cache.set(id, { result: finalResult, fetchedAt: finalResult.fetchedAt });
      }
      revision += 1;
      return finalResult;
    })().finally(() => {
      inflight.delete(id);
    });

    inflight.set(id, promise);
    return promise;
  }

  /**
   * Concurrently query the requested provider subset (or all registered providers).
   * @param {{ ids?: string[], signal?: AbortSignal, force?: boolean }} [options]
   */
  async function queryAll({ ids, signal, force = false } = {}) {
    const list = ids && ids.length > 0 ? ids : [...PROVIDER_ORDER];
    for (const id of list) {
      if (!adapters[id]) {
        throw new BalanceError('unsupported', 'UNKNOWN_PROVIDER', `Unknown provider "${id}"`, false);
      }
    }
    const rows = await Promise.all(
      list.map((id) =>
        queryOne(id, { signal, force }).catch((err) => ({
          ...baseRow(id),
          status: err instanceof BalanceError ? err.status : 'upstream_error',
          error: {
            code: err instanceof BalanceError ? err.code : 'UNKNOWN',
            message: redact(err?.message || 'Query failed'),
            retryable: err instanceof BalanceError ? err.retryable : true,
          },
        }))
      )
    );

    const rowMap = Object.fromEntries(rows.map((r) => [r.provider, r]));
    const configured = await describeCredentials();
    const snapshot = await getStateSnapshot();
    const mergedProviders = snapshot.providers.map((p) => rowMap[p.provider] ?? p);
    const schedule = currentSchedule();
    const prefsState = preferences && typeof preferences.getState === 'function' ? preferences.getState() : undefined;

    return {
      revision,
      fetchedAt: Date.now(),
      providers: ids && ids.length > 0 ? rows : mergedProviders,
      allProviders: mergedProviders,
      configured,
      summary: summarize(mergedProviders),
      thresholds: {
        warnBalanceThreshold: config.warnBalanceThreshold,
        lowBalanceThreshold: config.lowBalanceThreshold,
      },
      ...(schedule ? { schedule } : {}),
      ...(prefsState ? { preferences: prefsState } : {}),
    };
  }

  function invalidate(id) {
    if (id) cache.delete(id);
    else cache.clear();
    revision += 1;
  }

  function setScheduleProvider(fn) {
    scheduleProvider = typeof fn === 'function' ? fn : null;
  }

  function resetSpendSnapshot(id) {
    spendSnapshots.reset(id);
  }

  return {
    getStateSnapshot,
    describeCredentials,
    queryOne,
    queryAll,
    invalidate,
    setScheduleProvider,
    resetSpendSnapshot,
  };
}
