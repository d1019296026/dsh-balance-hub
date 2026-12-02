import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { PROVIDER_ORDER } from './providers.js';
import { BalanceError } from './result.js';

function resolveDshHome() {
  const fromEnv = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : '';
  return fromEnv || join(homedir(), '.dsh');
}

/**
 * Resolve the persistent provider preferences JSON file path.
 * Allows test/config override via config.preferencesFilePath.
 * @param {Record<string, any> | undefined} config
 * @returns {string}
 */
export function resolvePreferencesFilePath(config) {
  if (config && typeof config.preferencesFilePath === 'string' && config.preferencesFilePath.trim()) {
    return resolve(config.preferencesFilePath.trim());
  }
  return join(resolveDshHome(), 'balance-hub-preferences.json');
}

function normalizeDisabledMap(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const id of PROVIDER_ORDER) {
    if (typeof raw[id] === 'boolean') {
      out[id] = raw[id];
    }
  }
  return out;
}

function readPersistedPreferences(filePath) {
  if (!filePath || !existsSync(filePath)) {
    return { disabledProviders: {}, updatedAt: 0 };
  }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object') {
      return { disabledProviders: {}, updatedAt: 0 };
    }
    return {
      disabledProviders: normalizeDisabledMap(parsed.disabledProviders),
      updatedAt: typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : 0,
    };
  } catch {
    return { disabledProviders: {}, updatedAt: 0 };
  }
}

function writePersistedPreferences(filePath, data) {
  if (!filePath) return;
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  renameSync(tmpPath, filePath);
}

/**
 * Create a persistent store for per-account query toggle switches.
 * Persisted user overrides take precedence over static config.disabledProviders defaults.
 * @param {{ config?: Record<string, any>, adapters?: Record<string, any> }} [opts]
 */
export function createPreferences({ config = {}, adapters } = {}) {
  const filePath = resolvePreferencesFilePath(config);
  const configDefaults = normalizeDisabledMap(config.disabledProviders);
  const initial = readPersistedPreferences(filePath);

  /** @type {Record<string, boolean>} */
  const overrides = { ...initial.disabledProviders };
  let updatedAt = initial.updatedAt;

  function isKnownProvider(id) {
    if (adapters) return Boolean(adapters[id]);
    return PROVIDER_ORDER.includes(id);
  }

  /**
   * Whether querying is currently disabled for the given provider id.
   * @param {string} id
   * @returns {boolean}
   */
  function isDisabled(id) {
    if (Object.prototype.hasOwnProperty.call(overrides, id)) {
      return Boolean(overrides[id]);
    }
    return Boolean(configDefaults[id]);
  }

  /**
   * Whether querying is currently enabled for the given provider id.
   * @param {string} id
   * @returns {boolean}
   */
  function isEnabled(id) {
    return !isDisabled(id);
  }

  /**
   * Snapshot of all per-provider query toggle states.
   */
  function getState() {
    const disabledProviders = {};
    const enabledProviders = {};
    for (const id of PROVIDER_ORDER) {
      const disabled = isDisabled(id);
      if (disabled) disabledProviders[id] = true;
      enabledProviders[id] = !disabled;
    }
    return {
      disabledProviders,
      enabledProviders,
      updatedAt,
    };
  }

  /**
   * Persist current overrides to disk.
   */
  function persist() {
    updatedAt = Date.now();
    writePersistedPreferences(filePath, {
      disabledProviders: { ...overrides },
      updatedAt,
    });
  }

  /**
   * Update a single provider's query toggle.
   * @param {string} id
   * @param {boolean} enabled
   */
  function setEnabled(id, enabled) {
    if (typeof id !== 'string' || !isKnownProvider(id)) {
      throw new BalanceError('unsupported', 'UNKNOWN_PROVIDER', `Unknown provider "${id}"`, false);
    }
    if (typeof enabled !== 'boolean') {
      throw new BalanceError('unsupported', 'INVALID_PREFERENCE', 'enabled must be a boolean', false);
    }
    overrides[id] = !enabled;
    persist();
    return getState();
  }

  /**
   * Validate and apply a toggle patch ({ provider, enabled } or { providers: { [id]: boolean } }).
   * @param {Record<string, any>} patch
   * @returns {{ state: ReturnType<typeof getState>, changedIds: string[] }}
   */
  function update(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new BalanceError('unsupported', 'INVALID_REQUEST', 'Request body must be a JSON object', false);
    }

    /** @type {Array<[string, boolean]>} */
    const entries = [];

    if (Object.prototype.hasOwnProperty.call(patch, 'provider')) {
      const id = typeof patch.provider === 'string' ? patch.provider.trim() : '';
      if (!id || !isKnownProvider(id)) {
        throw new BalanceError('unsupported', 'UNKNOWN_PROVIDER', `Unknown provider "${patch.provider}"`, false);
      }
      if (typeof patch.enabled !== 'boolean') {
        throw new BalanceError('unsupported', 'INVALID_PREFERENCE', 'enabled must be a boolean', false);
      }
      entries.push([id, patch.enabled]);
    } else if (patch.providers && typeof patch.providers === 'object' && !Array.isArray(patch.providers)) {
      const pairs = Object.entries(patch.providers);
      if (pairs.length === 0) {
        throw new BalanceError('unsupported', 'INVALID_PREFERENCE', 'providers map must not be empty', false);
      }
      for (const [id, enabled] of pairs) {
        if (!isKnownProvider(id)) {
          throw new BalanceError('unsupported', 'UNKNOWN_PROVIDER', `Unknown provider "${id}"`, false);
        }
        if (typeof enabled !== 'boolean') {
          throw new BalanceError('unsupported', 'INVALID_PREFERENCE', `enabled for "${id}" must be a boolean`, false);
        }
        entries.push([id, enabled]);
      }
    } else {
      throw new BalanceError(
        'unsupported',
        'INVALID_PREFERENCE',
        'Provide either { provider, enabled } or { providers: { [id]: boolean } }',
        false,
      );
    }

    const changedIds = [];
    for (const [id, enabled] of entries) {
      overrides[id] = !enabled;
      changedIds.push(id);
    }
    persist();
    return {
      state: getState(),
      changedIds,
    };
  }

  return {
    filePath,
    isDisabled,
    isEnabled,
    getState,
    setEnabled,
    update,
  };
}
