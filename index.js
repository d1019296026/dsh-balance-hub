import { ADAPTERS } from './host/adapters/index.js';
import { normalizeConfig } from './host/config.js';
import { createPreferences } from './host/preferences.js';
import { createRegistry } from './host/registry.js';
import { registerRoutes } from './host/routes.js';
import { createScheduler } from './host/scheduler.js';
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
  const preferences = createPreferences({ config, adapters: ADAPTERS });
  const registry = createRegistry({ ctx, config, adapters: ADAPTERS, preferences });
  const scheduler = createScheduler({ registry, config });
  registry.setScheduleProvider(() => scheduler.getScheduleState());
  registerRoutes(ctx, registry, ADAPTERS, scheduler, preferences);
  ctx.effect(() => {
    scheduler.start();
    return () => scheduler.dispose();
  }, 'dsh-balance-hub: scheduler');
  ctx.inject(['tools'], (toolsCtx) => registerTool(toolsCtx, registry));
}
