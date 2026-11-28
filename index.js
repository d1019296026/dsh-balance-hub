import { ADAPTERS } from './host/adapters/index.js';
import { normalizeConfig } from './host/config.js';
import { createRegistry } from './host/registry.js';
import { registerRoutes } from './host/routes.js';
import { registerTool } from './host/tool.js';

export const name = 'dsh-balance-hub';
export const inject = ['credentials', 'webServer', 'connection'];

/**
 * Host entry point for dsh-balance-hub.
 * @param {any} ctx
 * @param {any} rawConfig
 */
export function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig);
  const registry = createRegistry({ ctx, config, adapters: ADAPTERS });
  registerRoutes(ctx, registry, ADAPTERS);
  ctx.inject(['tools'], (toolsCtx) => registerTool(toolsCtx, registry));
}
