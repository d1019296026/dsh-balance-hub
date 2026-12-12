import { PROVIDER_ORDER } from './providers.js';

/**
 * Register the model-facing balance_query tool on ctx.tools using raw JSON Schema
 * (matches DSH ToolDefinition without requiring a bare-specifier import).
 * @param {any} ctx
 * @param {ReturnType<import('./registry.js').createRegistry>} registry
 */
export function registerTool(ctx, registry) {
  ctx.effect(() => ctx.tools.register({
    name: 'balance_query',
    description:
      'Query the recharge balances, Plan quotas and today\'s spend of the AI accounts configured in the Balance hub panel ' +
      '(DeepSeek, Zhipu API & Coding Plan, MiniMax API & Coding Plan, Kimi API & Coding Plan, ' +
      'Alibaba Bailian, Tencent Hunyuan, StepFun API & Step Plan, Volcano Engine API & Coding Plan, Xiaomi MiMo, Google Antigravity Plan, OpenDesign wallet & Coding Plan). ' +
      'Returns one row per entry with its available balance or quota windows, cash and granted split when exposed, ' +
      'todaySpend (today\'s consumption in the account currency; native when available, otherwise estimated after two fresh same-day balance queries), ' +
      'and an error explaining entries that are unconfigured, disabled by toggle, or failed. ' +
      'summary.todaySpendCny / summary.todaySpendUsd aggregate today\'s spend across accounts. ' +
      'For providers without a spend API, todaySpend is estimated from fresh same-day balance snapshots. ' +
      'Results are cached for 60 seconds unless refresh is true.',
    parameters: {
      type: 'object',
      properties: {
        providers: {
          type: 'array',
          items: { type: 'string' },
          description: `Provider ids to query: ${PROVIDER_ORDER.join(', ')}. Omit for all.`,
        },
        refresh: {
          type: 'boolean',
          description: 'Query the providers again instead of using the 60-second cache.',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      exec?.signal?.throwIfAborted?.();
      const ids = Array.isArray(args?.providers) && args.providers.length > 0
        ? args.providers.map((id) => String(id).trim()).filter(Boolean)
        : undefined;
      if (args?.refresh) {
        (ids ?? PROVIDER_ORDER).forEach((id) => registry.invalidate(id));
      }
      const res = await registry.queryAll({ ids, signal: exec?.signal, force: Boolean(args?.refresh) });
      return {
        revision: res.revision,
        fetchedAt: res.fetchedAt,
        providers: res.providers,
        summary: res.summary,
      };
    },
    presentCall: () => ({
      card: 'generic',
      title: '查询供应商余额',
      kind: 'read',
    }),
    presentResult: (_args, result) => ({
      card: 'generic',
      title: result.isError ? '余额查询失败' : '供应商余额已查询',
      content: result.content,
    }),
  }), 'dsh-balance-hub: balance_query tool');
}
