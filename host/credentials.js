import { hasOfficialAgyCli, resolveAgyBinary } from './adapters/antigravity.js';
import { hasOfficialVelaCli, resolveVelaBinary } from './adapters/opendesign-cli.js';
import { PROVIDER_ORDER } from './providers.js';
import { BalanceError, resolveBaseUrl } from './result.js';

export const CREDENTIAL_SCOPE = 'balance-hub';
const KEY_SEGMENT_PATTERN = /^[a-z][a-z0-9-]*$/;

/**
 * Build the <scope>/<id> credential key matching @deepseek-ai/dsh-credentials without
 * importing a bare package specifier from outside the profile node_modules tree.
 * @param {string} id
 */
export function getCredentialKey(id) {
  for (const segment of [CREDENTIAL_SCOPE, id]) {
    if (!KEY_SEGMENT_PATTERN.test(segment)) {
      throw new TypeError(`Invalid credential key segment "${segment}"`);
    }
  }
  return `${CREDENTIAL_SCOPE}/${id}`;
}

/**
 * Read the raw stored CredentialRecord on demand. Callers must drop references immediately.
 * @param {any} ctx
 * @param {string} id
 */
export async function readProviderCredential(ctx, id) {
  return ctx.credentials.readRecord(getCredentialKey(id));
}

/**
 * Describe credential configuration status for all providers without exposing secret values.
 * Reads non-secret metadata (baseUrl, region, mode) only from non-secret fields when needed.
 * @param {any} ctx
 * @param {Record<string, any>} adapters
 */
export async function describeAllCredentials(ctx, adapters, config) {
  const rows = [];
  for (const id of PROVIDER_ORDER) {
    const adapter = adapters[id];
    const key = getCredentialKey(id);
    const info = await ctx.credentials.describeRecord(key);
    let baseUrl;
    let region;
    let agyPath;
    let proxyUrl;
    let velaPath;
    let workspaceId;
    let modelId;
    if (info?.configured) {
      const record = await ctx.credentials.readRecord(key);
      if (record?.kind === 'api-key') {
        baseUrl = record.env?.BALANCE_HUB_BASE_URL || undefined;
      } else if (record?.kind === 'grant' && record.payload && typeof record.payload === 'object') {
        baseUrl = typeof record.payload.baseUrl === 'string' ? record.payload.baseUrl : undefined;
        region = typeof record.payload.region === 'string' ? record.payload.region : undefined;
        agyPath = typeof record.payload.agyPath === 'string' ? record.payload.agyPath : undefined;
        proxyUrl = typeof record.payload.proxyUrl === 'string' ? record.payload.proxyUrl : undefined;
        velaPath = typeof record.payload.velaPath === 'string' ? record.payload.velaPath : undefined;
        workspaceId = typeof record.payload.workspaceId === 'string' ? record.payload.workspaceId : undefined;
        modelId = typeof record.payload.modelId === 'string' ? record.payload.modelId : undefined;
      }
    }
    const autoDetected =
      (id === 'antigravity' && !info?.configured && hasOfficialAgyCli(undefined, config)) ||
      (id === 'opendesign' && !info?.configured && hasOfficialVelaCli(undefined, config));
    if (autoDetected && !agyPath && id === 'antigravity') {
      agyPath = resolveAgyBinary(undefined, config) || undefined;
    }
    if (autoDetected && !velaPath && id === 'opendesign') {
      velaPath = resolveVelaBinary(undefined, config) || undefined;
    }
    rows.push({
      id,
      label: adapter.meta.label,
      defaultOrigin: adapter.meta.defaultOrigin,
      allowedHosts: adapter.meta.hosts,
      supportedKinds: adapter.meta.supportedKinds,
      configured: Boolean(info?.configured) || autoDetected,
      autoDetected,
      kind: info?.kind ?? adapter.meta.credKind,
      writable: info?.writable ?? true,
      baseUrl,
      region,
      agyPath,
      proxyUrl,
      velaPath,
      workspaceId,
      modelId,
    });
  }
  return rows;
}

/**
 * Validate and persist a provider credential record into DSH credentials.
 * @param {any} ctx
 * @param {string} id
 * @param {any} adapter
 * @param {Record<string, any>} input
 */
export async function saveProviderCredential(ctx, id, adapter, input) {
  if (!input || typeof input !== 'object') {
    throw new BalanceError('unsupported', 'INVALID_REQUEST', 'Request body must be a JSON object', false);
  }
  const kind = input.kind;
  if (!adapter.meta.supportedKinds.includes(kind)) {
    throw new BalanceError('unsupported', 'UNSUPPORTED_KIND', `Provider "${id}" does not support kind "${kind}"`, false);
  }

  let normalizedBaseUrl;
  if (typeof input.baseUrl === 'string' && input.baseUrl.trim()) {
    const { url } = resolveBaseUrl(input.baseUrl, adapter.meta.defaultOrigin, adapter.meta.hosts);
    normalizedBaseUrl = url.href.replace(/\/+$/, '');
  }

  const key = getCredentialKey(id);
  await ctx.credentials.modifyRecord(key, async (current) => {
    if (kind === 'api-key') {
      const trimmedKey = typeof input.key === 'string' ? input.key.trim() : '';
      const existingKey = current?.kind === 'api-key' ? (current.key ?? '').trim() : '';
      const finalKey = trimmedKey || existingKey;
      if (!finalKey) {
        throw new BalanceError('unsupported', 'EMPTY_KEY', 'API Key must not be empty', false);
      }
      const env = normalizedBaseUrl ? { BALANCE_HUB_BASE_URL: normalizedBaseUrl } : undefined;
      return env ? { kind: 'api-key', key: finalKey, env } : { kind: 'api-key', key: finalKey };
    }

    if (id === 'antigravity') {
      const agyPath = typeof input.agyPath === 'string' ? input.agyPath.trim() : '';
      const proxyUrl = typeof input.proxyUrl === 'string' ? input.proxyUrl.trim() : '';
      if (proxyUrl) {
        let parsedProxy;
        try {
          parsedProxy = new URL(proxyUrl);
        } catch {
          throw new BalanceError('unsupported', 'INVALID_PROXY_URL', 'Proxy URL must be a valid URL', false);
        }
        if (!['http:', 'https:', 'socks5:', 'socks5h:', 'socks4:'].includes(parsedProxy.protocol)) {
          throw new BalanceError('unsupported', 'INVALID_PROXY_URL', 'Unsupported proxy protocol', false);
        }
      }
      const payload = { source: 'agy-cli' };
      if (agyPath) payload.agyPath = agyPath;
      if (proxyUrl) payload.proxyUrl = proxyUrl;
      return { kind: 'grant', payload };
    }

    if (id === 'opendesign' || id === 'opendesign-plan') {
      const prevVela = current?.kind === 'grant' && current.payload && typeof current.payload === 'object'
        ? current.payload
        : {};
      const pick = (field) => {
        const next = typeof input[field] === 'string' ? input[field].trim() : '';
        if (next) return next;
        return typeof prevVela[field] === 'string' ? prevVela[field].trim() : '';
      };
      const finalWorkspaceId = pick('workspaceId');
      if (id === 'opendesign-plan' && !finalWorkspaceId) {
        throw new BalanceError('unsupported', 'WORKSPACE_REQUIRED', 'OpenDesign Coding Plan 需要填写工作空间 ID', false);
      }
      const payload = { source: 'vela-cli' };
      const finalVelaPath = pick('velaPath');
      const finalModelId = pick('modelId');
      if (finalVelaPath) payload.velaPath = finalVelaPath;
      if (finalWorkspaceId) payload.workspaceId = finalWorkspaceId;
      if (finalModelId) payload.modelId = finalModelId;
      return { kind: 'grant', payload };
    }

    const prevPayload = current?.kind === 'grant' && current.payload && typeof current.payload === 'object'
      ? current.payload
      : {};
    const ak = typeof input.accessKey === 'string' ? input.accessKey.trim() : '';
    const sk = typeof input.secretKey === 'string' ? input.secretKey.trim() : '';
    const finalAk = ak || (typeof prevPayload.accessKey === 'string' ? prevPayload.accessKey.trim() : '');
    const finalSk = sk || (typeof prevPayload.secretKey === 'string' ? prevPayload.secretKey.trim() : '');
    if (!finalAk || !finalSk) {
      throw new BalanceError('unsupported', 'EMPTY_KEY', 'AccessKey/SecretId and SecretKey must not be empty', false);
    }
    const payload = {
      accessKey: finalAk,
      secretKey: finalSk,
    };
    const region = typeof input.region === 'string' ? input.region.trim() : '';
    if (region) payload.region = region;
    else if (id === 'volcengine') payload.region = 'cn-beijing';
    if (normalizedBaseUrl) payload.baseUrl = normalizedBaseUrl;
    return { kind: 'grant', payload };
  });
}

/**
 * Delete a provider credential record.
 * @param {any} ctx
 * @param {string} id
 */
export async function deleteProviderCredential(ctx, id) {
  await ctx.credentials.deleteRecord(getCredentialKey(id));
}
