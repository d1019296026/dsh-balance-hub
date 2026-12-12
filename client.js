window.__ModuleLoader__.load({
  id: 'dsh-balance-hub',
  factory(require) {
    const React = require('react');
    const { useState, useEffect, useCallback } = React;
    const h = React.createElement;

    const NS = 'dsh-balance-hub';
    const PANEL_ID = 'balance-hub';

    const zh = {
      panel: '余额',
      title: '账户充值余额 · 今日消费',
      refresh: '刷新全部',
      refreshing: '刷新中…',
      refreshOne: '刷新此项',
      lastUpdated: '更新于 {time}',
      notQueriedYet: '尚未查询',
      pendingRefresh: '已配置，点击刷新',
      unconfigured: '未配置',
      configure: '配置',
      auth_failed: '鉴权失败',
      forbidden: '无权限',
      rate_limited: '限流，请稍后再试',
      upstream_error: '接口异常',
      network_error: '网络错误',
      timeout: '请求超时',
      parse_error: '响应无法解析',
      unsupported: '已关闭查询',
      totalCny: '合计（CNY）',
      summaryNote: '不含 USD 与额度型账户',
      todaySpendCny: '今日消费（CNY）',
      todaySpendUsd: '今日消费（USD）',
      todaySpendNote: '原生账单 + 同日余额快照估算；部分平台存在出账延迟',
      todaySpend: '今日',
      todaySpendUnavailable: '今日消费：该平台无可用消费数据',
      todaySpendPending: '今日 待采样',
      configuredCount: '已配置 {n}/{total}',
      enabledCount: '已开启查询 {n}/{total}',
      toggleQueryOn: '开启查询',
      toggleQueryOff: '关闭查询',
      queryDisabledHint: '已关闭此账户查询；刷新全部、定时查询与工具查询将自动跳过。',
      savedDisabledSuccess: '凭据已保存（当前已关闭查询）',
      cash: '现金',
      granted: '赠送',
      frozen: '冻结',
      arrears: '欠费',
      credit: '授信',
      apiKey: 'API Key',
      secretId: 'SecretId',
      secretKey: 'SecretKey',
      accessKey: 'AccessKey',
      region: 'Region',
      baseUrl: 'Base URL（可选）',
      saveAndTest: '保存并测试',
      saving: '保存测试中…',
      clear: '清除凭据',
      clearing: '清除中…',
      mode: '接入模式',
      modeApiKey: 'API Key（Bearer）',
      modeAkSk: 'AK / SK（云计费 OpenAPI）',
      configuredPlaceholder: '已配置，留空则不修改',
      enterKeyPlaceholder: '请输入密钥',
      showSecret: '显示',
      hideSecret: '隐藏',
      detail: '返回明细',
      credentials: '凭据配置',
      cloudHintHunyuan: '需腾讯云 API SecretId / SecretKey（非混元 API Key），建议只读权限 QCloudFinanceReadOnlyAccess。',
      cloudHintVolc: '需火山引擎 IAM AK / SK（非方舟 API Key），建议只读权限 BillingReadOnly。',
      cloudHintVolcCoding: '需火山引擎 IAM AK / SK（可与火山余额共用同一对 AK/SK），调用 open.volcengineapi.com GetCodingPlanUsage。',
      cloudHintBailianAkSk: '需阿里云 RAM AK / SK（非百炼 API Key），建议只读权限 AliyunBSSReadOnlyAccess。',
      dotWarnTooltip: '余额低于预警阈值（默认 {warn}，可在 config 中调整 warnBalanceThreshold）',
      dotErrorTooltip: '余额低于低额阈值（默认 {low}）或查询出错',
      dotOkTooltip: '状态正常',
      minimaxHint: '按量付费余额接口（sk-api-*）；如同时有 Token/Coding Plan，请在下方「MiniMax Coding Plan」单独配置 sk-cp-*。',
      minimaxCodingHint: '使用 MiniMax Token Plan / Coding Plan Key（sk-cp-*）。',
      zhipuHint: '查询智谱账户现金/可用余额；如同时有 Coding Plan，请在下方「智谱 Coding Plan」单独配置。',
      zhipuCodingHint: '查询智谱 Coding Plan 5h/周/月配额；若与 API 共用同一把 Key，直接在此再保存一次即可。',
      kimiHint: '查询 Moonshot API 充值余额（api.moonshot.cn / .ai）。',
      kimiCodingHint: '使用 Kimi Code 专属 Key（api.kimi.com/coding/v1），与 Moonshot API Key 独立。',
      stepfunHint: '查询阶跃星辰开放平台账户可用余额；今日消费按同日两次余额快照估算。',
      stepfunPlanHint: '查询阶跃星辰 Step Plan 的 Credit 月池/额度桶用量，可复用同一个开放平台 API Key。',
      opendesignHint: '通过 OpenDesign 桌面端自带的官方 vela CLI 读取钱包余额（复用桌面端登录态，不保存任何密钥）；需先安装并登录 OpenDesign。',
      opendesignPlanHint: '通过官方 vela CLI 读取 Coding Plan 的 5 小时 / 7 天额度窗口；必须填写工作空间 ID。',
      velaPathLabel: 'vela 可执行路径（可选）',
      velaPathPlaceholder: '留空自动查找 OpenDesign 桌面端自带的 vela',
      workspaceIdLabel: '工作空间 ID',
      workspaceIdPlaceholder: '可通过 vela team-projects list 查看',
      modelIdLabel: '模型 ID（可选）',
      codingUsed: '已用',
      codingRemaining: '剩余',
      notSubscribed: '未订阅套餐',
      codingPlanNote: '说明：智谱、MiniMax、Kimi、字节火山、阶跃星辰均支持同时展示 API 余额与 Plan 配额；谷歌 Antigravity 直接调用官方 agy CLI (/usage) 查询配额；阿里百炼 Coding Plan 官方未提供额度查询 API。',
      antigravityHint: '直接调用本机官方 Google Antigravity CLI（agy -p /usage --output-format json）获取 5h 与周额度，不依赖其他插件。未开启 TUN 代理时可填写代理 URL。',
      agyPathLabel: 'agy 可执行路径（可选）',
      agyPathPlaceholder: '留空自动查找系统 agy（或 %LOCALAPPDATA%\\agy\\bin\\agy.exe）',
      proxyUrlLabel: '代理 URL（可选）',
      proxyUrlPlaceholder: '如 http://127.0.0.1:7897（留空跟随系统网络）',
      autoLinked: '官方 agy CLI',
      resetToAuto: '恢复自动检测',
      scheduleTitle: '定时查询',
      scheduleOn: '已开启',
      scheduleOff: '已关闭',
      scheduleMinutesUnit: '分钟',
      scheduleApply: '应用',
      scheduleIntervalInvalid: '请输入 1 到 1440 之间的整数分钟数',
      scheduleRunning: '自动查询中…',
      scheduleNextRun: '每 {n} 分钟 · 下次 {time}',
      scheduleLastRun: '上次 {time}',
      scheduleSaved: '定时查询已更新',
      savedSuccess: '已保存并完成验证',
      clearedSuccess: '已清除凭据',
      cooldownMsg: '全量刷新间隔至少 10 秒，请稍候再试。',
    };

    const en = {
      panel: 'Balance',
      title: 'Account balances · Today',
      refresh: 'Refresh all',
      refreshing: 'Refreshing…',
      refreshOne: 'Refresh',
      lastUpdated: 'Updated at {time}',
      notQueriedYet: 'Not queried yet',
      pendingRefresh: 'Configured, click refresh',
      unconfigured: 'Unconfigured',
      configure: 'Configure',
      auth_failed: 'Auth failed',
      forbidden: 'Forbidden',
      rate_limited: 'Rate limited',
      upstream_error: 'Upstream error',
      network_error: 'Network error',
      timeout: 'Timeout',
      parse_error: 'Parse error',
      unsupported: 'Query off',
      totalCny: 'Total (CNY)',
      summaryNote: 'Excludes USD & quota plans',
      todaySpendCny: 'Today (CNY)',
      todaySpendUsd: 'Today (USD)',
      todaySpendNote: 'Native bills + same-day balance estimates; some platforms settle with a delay',
      todaySpend: 'Today',
      todaySpendUnavailable: 'Today: no spend data available',
      todaySpendPending: 'Today pending',
      configuredCount: 'Configured {n}/{total}',
      enabledCount: 'Query on {n}/{total}',
      toggleQueryOn: 'Enable query',
      toggleQueryOff: 'Disable query',
      queryDisabledHint: 'Query is disabled for this account; refresh all, scheduled runs, and tool calls will skip it.',
      savedDisabledSuccess: 'Credentials saved (query is currently off)',
      cash: 'Cash',
      granted: 'Granted',
      frozen: 'Frozen',
      arrears: 'Arrears',
      credit: 'Credit',
      apiKey: 'API Key',
      secretId: 'SecretId',
      secretKey: 'SecretKey',
      accessKey: 'AccessKey',
      region: 'Region',
      baseUrl: 'Base URL (optional)',
      saveAndTest: 'Save & test',
      saving: 'Testing…',
      clear: 'Clear',
      clearing: 'Clearing…',
      mode: 'Auth mode',
      modeApiKey: 'API Key (Bearer)',
      modeAkSk: 'AK / SK (Cloud OpenAPI)',
      configuredPlaceholder: 'Configured (leave blank to keep)',
      enterKeyPlaceholder: 'Enter credential value',
      showSecret: 'Show',
      hideSecret: 'Hide',
      detail: 'Details',
      credentials: 'Credentials',
      cloudHintHunyuan: 'Requires Tencent Cloud SecretId / SecretKey (not Hunyuan API Key). QCloudFinanceReadOnlyAccess recommended.',
      cloudHintVolc: 'Requires Volcengine IAM AK / SK (not Ark API Key). BillingReadOnly recommended.',
      cloudHintVolcCoding: 'Requires Volcengine IAM AK / SK (can share with Volcengine balance). Calls GetCodingPlanUsage.',
      cloudHintBailianAkSk: 'Requires Aliyun RAM AK / SK (not Bailian API Key). AliyunBSSReadOnlyAccess recommended.',
      dotWarnTooltip: 'Balance below warning threshold (default {warn}; configurable via warnBalanceThreshold)',
      dotErrorTooltip: 'Balance below low threshold (default {low}) or query failed',
      dotOkTooltip: 'Healthy',
      minimaxHint: 'Pay-as-you-go balance (sk-api-*); configure sk-cp-* separately in MiniMax Coding Plan below.',
      minimaxCodingHint: 'Uses MiniMax Token Plan / Coding Plan key (sk-cp-*).',
      zhipuHint: 'Queries Zhipu cash/available balance; configure Coding Plan separately in the row below.',
      zhipuCodingHint: 'Queries Zhipu Coding Plan 5h/weekly/monthly quotas; re-enter your key here if shared with API.',
      kimiHint: 'Queries Moonshot API recharge balance (api.moonshot.cn / .ai).',
      kimiCodingHint: 'Uses your Kimi Code key (api.kimi.com/coding/v1), separate from Moonshot API key.',
      stepfunHint: 'Queries the StepFun account balance; today spend is estimated from two same-day balance snapshots.',
      stepfunPlanHint: 'Queries StepFun Step Plan Credit buckets; can reuse the same open-platform API key.',
      opendesignHint: 'Reads the wallet through the official vela CLI bundled with the OpenDesign desktop app (reuses its login session, stores no secrets). Install and sign in to OpenDesign first.',
      opendesignPlanHint: 'Reads Coding Plan 5-hour / 7-day windows through the official vela CLI; a workspace ID is required.',
      velaPathLabel: 'vela executable path (optional)',
      velaPathPlaceholder: 'Leave blank to auto-detect the vela bundled with OpenDesign',
      workspaceIdLabel: 'Workspace ID',
      workspaceIdPlaceholder: 'List it with vela team-projects list',
      modelIdLabel: 'Model ID (optional)',
      codingUsed: 'used',
      codingRemaining: 'left',
      notSubscribed: 'No active plan',
      codingPlanNote: 'Note: Zhipu, MiniMax, Kimi, Volcano Engine, and StepFun show API balance and Plan quotas side by side; Google Antigravity invokes official agy CLI (/usage) directly; Bailian Coding Plan has no public quota API.',
      antigravityHint: 'Directly invokes the official Google Antigravity CLI (agy -p /usage --output-format json) for 5h & weekly quotas, independent of any other plugin.',
      agyPathLabel: 'agy executable path (optional)',
      agyPathPlaceholder: 'Leave blank to auto-detect agy on PATH / LocalAppData',
      proxyUrlLabel: 'Proxy URL (optional)',
      proxyUrlPlaceholder: 'e.g. http://127.0.0.1:7897 (optional)',
      autoLinked: 'Official agy CLI',
      resetToAuto: 'Reset to auto',
      scheduleTitle: 'Scheduled refresh',
      scheduleOn: 'On',
      scheduleOff: 'Off',
      scheduleMinutesUnit: 'min',
      scheduleApply: 'Apply',
      scheduleIntervalInvalid: 'Enter an integer between 1 and 1440 minutes',
      scheduleRunning: 'Auto-refreshing…',
      scheduleNextRun: 'Every {n}m · Next {time}',
      scheduleLastRun: 'Last {time}',
      scheduleSaved: 'Schedule updated',
      savedSuccess: 'Saved and tested',
      clearedSuccess: 'Credential cleared',
      cooldownMsg: 'Please wait at least 10s between full refreshes.',
    };

    const ABSOLUTE_URL = /^[a-z][a-z\d+.-]*:/i;
    function resolveApiUrl(path) {
      const base = typeof document !== 'undefined' && document.baseURI ? document.baseURI : undefined;
      if (ABSOLUTE_URL.test(path) || path.startsWith('//') || !base) return path;
      try {
        const docUrl = new URL(base);
        const target = new URL(path.startsWith('/') ? path.slice(1) : path, docUrl);
        if (target.protocol === 'http:' || target.protocol === 'https:') {
          return target.pathname + target.search + target.hash;
        }
        return target.href;
      } catch {
        return path;
      }
    }

    async function apiRequest(path, init) {
      const url = resolveApiUrl(path);
      const headers = { ...(init?.headers ?? {}) };
      if (init?.body !== undefined && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
      }
      const res = await fetch(url, { ...init, headers });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const err = new Error(data?.error?.message || data?.error?.code || `HTTP ${res.status}`);
        err.status = res.status;
        err.code = data?.error?.code;
        throw err;
      }
      return data;
    }

    function formatAmount(currency, amount) {
      if (typeof amount !== 'number' || !Number.isFinite(amount)) return '—';
      const symbol = currency === 'USD' ? '$' : '¥';
      return `${symbol} ${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }

    function formatTime(epochMs) {
      if (!epochMs) return '';
      try {
        return new Date(epochMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      } catch {
        return '';
      }
    }

    function windowPercent(w) {
      if (typeof w.usedPercent === 'number' && Number.isFinite(w.usedPercent)) return w.usedPercent;
      return w.total > 0 ? Math.round((w.used / w.total) * 100) : 0;
    }

    function formatWindows(windows, t) {
      if (!Array.isArray(windows) || windows.length === 0) return '';
      return windows
        .map((w) => `${w.label} ${t('codingUsed')} ${windowPercent(w)}%`)
        .join(' · ');
    }

    function formatWindowSub(row, t) {
      if (!Array.isArray(row.windows) || row.windows.length === 0) return '';
      const parts = [];
      if (row.detail?.plan) parts.push(String(row.detail.plan));
      for (const w of row.windows) {
        const pct = windowPercent(w);
        const rem = Math.max(0, Math.round((100 - pct) * 100) / 100);
        const reset = w.resetAt ? ` @${formatTime(w.resetAt)}` : '';
        parts.push(`${w.label} ${t('codingRemaining')} ${rem}%${reset}`);
      }
      return parts.join(' · ');
    }

    function formatSpendCompact(currency, amount) {
      if (typeof amount !== 'number' || !Number.isFinite(amount)) return '';
      const symbol = currency === 'USD' ? '$' : '¥';
      return `${symbol}${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }

    function statusTone(row, cfg, thresholds) {
      if (!cfg?.configured && row.status === 'unconfigured') return 'idle';
      if (row.status === 'unconfigured' && cfg?.configured && !row.fetchedAt) return 'idle';
      if (row.status === 'unsupported') return 'idle';
      if (row.status !== 'ok') return 'error';
      if (row.currency === 'credits') {
        const maxPct = Array.isArray(row.windows)
          ? row.windows.reduce((m, w) => Math.max(m, windowPercent(w)), 0)
          : 0;
        if (maxPct >= 95) return 'error';
        if (maxPct >= 75) return 'warn';
        return 'success';
      }
      const warn = thresholds?.warnBalanceThreshold ?? 50;
      const low = thresholds?.lowBalanceThreshold ?? 10;
      if (typeof row.totalBalance === 'number') {
        if (row.totalBalance < low) return 'error';
        if (row.totalBalance < warn) return 'warn';
      }
      return 'success';
    }

    const BASE_URL_PRESETS = {
      kimi: [
        { label: 'CN (.cn)', value: 'https://api.moonshot.cn' },
        { label: 'Global (.ai)', value: 'https://api.moonshot.ai' },
      ],
      'kimi-coding': [
        { label: 'Kimi Code', value: 'https://api.kimi.com' },
      ],
      minimax: [
        { label: 'CN (minimaxi.com)', value: 'https://api.minimaxi.com' },
        { label: 'Global (minimax.io)', value: 'https://api.minimax.io' },
      ],
      'minimax-coding': [
        { label: 'CN (minimaxi.com)', value: 'https://api.minimaxi.com' },
        { label: 'Global (minimax.io)', value: 'https://api.minimax.io' },
      ],
      zhipu: [
        { label: 'CN', value: 'https://open.bigmodel.cn' },
        { label: 'Z.AI Global', value: 'https://api.z.ai' },
      ],
      'zhipu-coding': [
        { label: 'CN', value: 'https://open.bigmodel.cn' },
        { label: 'Z.AI Global', value: 'https://api.z.ai' },
      ],
    };

    const PANEL_STYLES = `
      .bh-root {
        display: flex;
        flex-direction: column;
        height: 100%;
        min-height: 0;
        background: var(--dsw-alias-bg-base);
        color: var(--dsw-alias-label-primary);
        font-size: 13px;
        line-height: 1.45;
        overflow-y: auto;
        overflow-x: hidden;
        padding: 20px 24px 28px;
        box-sizing: border-box;
      }
      .bh-container {
        width: 100%;
        max-width: 820px;
        margin: 0 auto;
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .bh-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
      }
      .bh-title {
        font-size: 18px;
        font-weight: 600;
        margin: 0;
        color: var(--dsw-alias-label-primary);
      }
      .bh-actions {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
      }
      .bh-meta {
        font-size: 12px;
        color: var(--dsw-alias-label-caption);
      }
      .bh-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        height: 30px;
        padding: 0 12px;
        border-radius: 8px;
        border: 1px solid var(--dsw-alias-border-l3);
        background: var(--dsw-alias-card-fill);
        color: var(--dsw-alias-label-primary);
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        white-space: nowrap;
      }
      .bh-btn:hover:not(:disabled) {
        background: var(--dsw-alias-interactive-bg-hover);
      }
      .bh-btn:disabled {
        opacity: 0.55;
        cursor: default;
      }
      .bh-btn-primary {
        border-color: transparent;
        background: var(--dsw-alias-button-primary-fill);
        color: var(--dsw-alias-label-on-color, #ffffff);
      }
      .bh-btn-primary:hover:not(:disabled) {
        background: var(--dsw-alias-button-primary-hover);
      }
      .bh-btn-danger {
        color: var(--dsw-alias-state-error-primary);
      }
      .bh-btn-danger:hover:not(:disabled) {
        background: var(--dsw-alias-interactive-bg-hover-danger);
      }
      .bh-banner {
        padding: 8px 12px;
        border-radius: 8px;
        border: 1px solid var(--dsw-alias-border-l3);
        background: var(--dsw-alias-bg-layer-2);
        color: var(--dsw-alias-label-secondary);
        font-size: 12px;
      }
      .bh-banner-error {
        border-color: var(--dsw-alias-state-error-primary);
        color: var(--dsw-alias-state-error-primary);
      }
      .bh-summary {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        padding: 12px 16px;
        border-radius: 12px;
        border: 1px solid var(--dsw-alias-border-l3);
        background: var(--dsw-alias-bg-layer-1);
      }
      .bh-summary-left {
        display: flex;
        align-items: baseline;
        gap: 10px;
        flex-wrap: wrap;
      }
      .bh-summary-total {
        font-size: 20px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
      }
      .bh-summary-spend {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
        padding: 10px 16px;
        border-radius: 12px;
        border: 1px solid var(--dsw-alias-border-l3);
        background: var(--dsw-alias-bg-layer-2);
      }
      .bh-summary-spend-value {
        font-size: 16px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        color: var(--dsw-alias-label-primary);
      }
      .bh-summary-spend-sep {
        color: var(--dsw-alias-border-l3);
      }
      .bh-spend-badge {
        font-size: 11px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        padding: 1px 7px;
        border-radius: 999px;
        border: 1px solid var(--dsw-alias-border-l3);
        background: var(--dsw-alias-bg-layer-2);
        color: var(--dsw-alias-label-secondary);
        white-space: nowrap;
      }
      .bh-spend-badge-zero {
        opacity: 0.7;
      }
      .bh-spend-badge-na {
        opacity: 0.5;
        font-weight: 500;
      }
      .bh-list {
        display: flex;
        flex-direction: column;
        border-radius: 12px;
        border: 1px solid var(--dsw-alias-border-l3);
        background: var(--dsw-alias-bg-layer-1);
        overflow: hidden;
      }
      .bh-item + .bh-item {
        border-top: 1px solid var(--dsw-alias-border-l2);
      }
      .bh-row-wrap {
        display: flex;
        align-items: center;
      }
      .bh-row-wrap:hover {
        background: var(--dsw-alias-interactive-bg-hover);
      }
      .bh-item-disabled .bh-row {
        opacity: 0.6;
      }
      .bh-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 12px 6px 12px 14px;
        cursor: pointer;
        background: transparent;
        border: none;
        flex: 1 1 auto;
        min-width: 0;
        text-align: left;
        color: inherit;
        font: inherit;
      }
      .bh-switch-cell {
        display: flex;
        align-items: center;
        padding: 0 14px 0 6px;
        flex: 0 0 auto;
      }
      .bh-switch {
        position: relative;
        display: inline-flex;
        align-items: center;
        width: 34px;
        height: 20px;
        padding: 2px;
        border: none;
        border-radius: 999px;
        background: var(--dsw-alias-border-l3);
        cursor: pointer;
        transition: background 0.16s ease, opacity 0.16s ease;
        box-sizing: border-box;
      }
      .bh-switch-on {
        background: var(--dsw-alias-button-primary-fill);
      }
      .bh-switch:disabled {
        opacity: 0.5;
        cursor: default;
      }
      .bh-switch-thumb {
        width: 16px;
        height: 16px;
        border-radius: 999px;
        background: #ffffff;
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.22);
        transition: transform 0.16s ease;
        transform: translateX(0);
      }
      .bh-switch-on .bh-switch-thumb {
        transform: translateX(14px);
      }
      .bh-row-left {
        display: flex;
        align-items: center;
        gap: 10px;
        min-width: 0;
        flex: 1 1 auto;
      }
      .bh-dot {
        width: 8px;
        height: 8px;
        border-radius: 999px;
        flex: 0 0 auto;
      }
      .bh-dot-success { background: var(--dsw-alias-state-success-primary); }
      .bh-dot-warn { background: var(--dsw-alias-state-warn-primary); }
      .bh-dot-error { background: var(--dsw-alias-state-error-primary); }
      .bh-dot-idle { background: var(--dsw-alias-state-idle-primary); }
      .bh-name-col {
        display: flex;
        flex-direction: column;
        min-width: 0;
      }
      .bh-name-line {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }
      .bh-name {
        font-weight: 600;
        color: var(--dsw-alias-label-primary);
      }
      .bh-tag {
        font-size: 11px;
        padding: 1px 6px;
        border-radius: 999px;
        border: 1px solid var(--dsw-alias-border-l3);
        color: var(--dsw-alias-label-secondary);
        background: var(--dsw-alias-bg-layer-2);
      }
      .bh-sub {
        font-size: 12px;
        color: var(--dsw-alias-label-secondary);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .bh-row-right {
        display: flex;
        align-items: center;
        justify-content: flex-end;
        flex-wrap: wrap;
        gap: 10px;
        flex: 0 0 auto;
      }
      .bh-amount {
        font-size: 14px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        text-align: right;
      }
      .bh-amount-windows {
        font-size: 12px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        text-align: right;
        max-width: 340px;
        white-space: normal;
        line-height: 1.35;
      }
      .bh-schedule {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        padding: 10px 14px;
        border-radius: 12px;
        border: 1px solid var(--dsw-alias-border-l3);
        background: var(--dsw-alias-bg-layer-1);
      }
      .bh-schedule-group {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }
      .bh-pill-active {
        border-color: var(--dsw-alias-border-selected);
        color: var(--dsw-alias-label-primary);
        font-weight: 600;
      }
      .bh-interval-input {
        width: 62px;
        height: 26px;
        padding: 0 6px;
        border-radius: 6px;
        border: 1px solid var(--dsw-alias-border-l3);
        background: var(--dsw-alias-bg-base);
        color: var(--dsw-alias-label-primary);
        font-size: 12px;
        text-align: center;
        font-variant-numeric: tabular-nums;
        outline: none;
        box-sizing: border-box;
      }
      .bh-interval-input:focus {
        border-color: var(--dsw-alias-border-selected);
      }
      .bh-btn-sm {
        height: 26px;
        padding: 0 10px;
        font-size: 11px;
      }
      .bh-amount-error {
        font-size: 12px;
        font-weight: 500;
        color: var(--dsw-alias-state-error-primary);
        max-width: 200px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .bh-amount-muted {
        font-size: 12px;
        font-weight: 500;
        color: var(--dsw-alias-label-caption);
      }
      .bh-chevron {
        color: var(--dsw-alias-label-caption);
        font-size: 14px;
        width: 14px;
        text-align: center;
      }
      .bh-drawer {
        padding: 12px 14px 16px 32px;
        border-top: 1px solid var(--dsw-alias-border-l2);
        background: var(--dsw-alias-bg-layer-2);
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .bh-section-title {
        font-size: 12px;
        font-weight: 600;
        color: var(--dsw-alias-label-secondary);
        margin: 0;
      }
      .bh-detail-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
        gap: 6px 14px;
        font-size: 12px;
      }
      .bh-detail-cell {
        display: flex;
        flex-direction: column;
        min-width: 0;
      }
      .bh-detail-k {
        color: var(--dsw-alias-label-caption);
        font-size: 11px;
      }
      .bh-detail-v {
        color: var(--dsw-alias-label-primary);
        word-break: break-all;
      }
      .bh-form {
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .bh-field {
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .bh-label {
        font-size: 12px;
        color: var(--dsw-alias-label-secondary);
      }
      .bh-input-wrap {
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .bh-input {
        flex: 1 1 auto;
        min-width: 0;
        height: 32px;
        padding: 0 10px;
        border-radius: 8px;
        border: 1px solid var(--dsw-alias-border-l3);
        background: var(--dsw-alias-bg-base);
        color: var(--dsw-alias-label-primary);
        font-size: 12px;
        outline: none;
        box-sizing: border-box;
      }
      .bh-input:focus {
        border-color: var(--dsw-alias-border-selected);
      }
      .bh-presets {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }
      .bh-pill {
        font-size: 11px;
        padding: 2px 8px;
        border-radius: 999px;
        border: 1px solid var(--dsw-alias-border-l3);
        background: var(--dsw-alias-bg-base);
        color: var(--dsw-alias-label-secondary);
        cursor: pointer;
      }
      .bh-pill:hover {
        background: var(--dsw-alias-interactive-bg-hover);
        color: var(--dsw-alias-label-primary);
      }
      .bh-form-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      .bh-hint {
        font-size: 11px;
        color: var(--dsw-alias-label-caption);
      }
      @media (max-width: 480px) {
        .bh-root { padding: 14px 12px 24px; }
        .bh-drawer { padding: 12px; }
      }
    `;

    function PanelIcon({ size = 18 }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('rect', { x: 3, y: 6, width: 18, height: 13, rx: 3 }),
        h('path', { d: 'M3 10h18' }),
        h('rect', { x: 14.5, y: 12.5, width: 6.5, height: 4, rx: 1.2 }),
        h('circle', { cx: 17, cy: 14.5, r: 0.7, fill: 'currentColor', stroke: 'none' }),
      );
    }

    function resolveSupportedMode(cfg) {
      const supported = Array.isArray(cfg?.supportedKinds) && cfg.supportedKinds.length > 0
        ? cfg.supportedKinds
        : ['api-key'];
      return supported.includes(cfg?.kind) ? cfg.kind : supported[0];
    }

    function ProviderDrawer({ row, cfg, isEnabled, t, onSave, onClear, onRefreshOne, busy }) {
      const isAntigravity = row.provider === 'antigravity';
      const isOpenDesign = row.provider === 'opendesign' || row.provider === 'opendesign-plan';
      const isOpenDesignPlan = row.provider === 'opendesign-plan';
      const supportsBoth = Array.isArray(cfg?.supportedKinds) && cfg.supportedKinds.length > 1;
      const [mode, setMode] = useState(() => resolveSupportedMode(cfg));
      const [apiKey, setApiKey] = useState('');
      const [accessKey, setAccessKey] = useState('');
      const [secretKey, setSecretKey] = useState('');
      const [agyPath, setAgyPath] = useState(cfg?.autoDetected ? '' : (cfg?.agyPath || ''));
      const [proxyUrl, setProxyUrl] = useState(cfg?.proxyUrl || '');
      const [velaPath, setVelaPath] = useState(cfg?.autoDetected ? '' : (cfg?.velaPath || ''));
      const [workspaceId, setWorkspaceId] = useState(cfg?.workspaceId || '');
      const [modelId, setModelId] = useState(cfg?.modelId || '');
      const isVolc = row.provider === 'volcengine' || row.provider === 'volcengine-coding';
      const [region, setRegion] = useState(cfg?.region || (isVolc ? 'cn-beijing' : ''));
      const [baseUrl, setBaseUrl] = useState(cfg?.baseUrl || '');
      const [showSecrets, setShowSecrets] = useState(false);
      const [feedback, setFeedback] = useState(null);

      useEffect(() => {
        setMode(resolveSupportedMode(cfg));
        setRegion(cfg?.region || (isVolc ? 'cn-beijing' : ''));
        setBaseUrl(cfg?.baseUrl || '');
        setAgyPath(cfg?.autoDetected ? '' : (cfg?.agyPath || ''));
        setProxyUrl(cfg?.proxyUrl || '');
        setVelaPath(cfg?.autoDetected ? '' : (cfg?.velaPath || ''));
        setWorkspaceId(cfg?.workspaceId || '');
        setModelId(cfg?.modelId || '');
      }, [cfg, row.provider, isVolc]);

      const presets = BASE_URL_PRESETS[row.provider];
      const hintText =
        isAntigravity
          ? t('antigravityHint')
          : isOpenDesign
            ? (isOpenDesignPlan ? t('opendesignPlanHint') : t('opendesignHint'))
            : row.provider === 'hunyuan'
          ? t('cloudHintHunyuan')
          : row.provider === 'volcengine'
            ? t('cloudHintVolc')
            : row.provider === 'volcengine-coding'
              ? t('cloudHintVolcCoding')
              : row.provider === 'bailian'
              ? t('cloudHintBailianAkSk')
              : row.provider === 'minimax'
                ? t('minimaxHint')
                : row.provider === 'minimax-coding'
                  ? t('minimaxCodingHint')
                  : row.provider === 'zhipu'
                    ? t('zhipuHint')
                    : row.provider === 'zhipu-coding'
                      ? t('zhipuCodingHint')
                      : row.provider === 'kimi'
                        ? t('kimiHint')
                        : row.provider === 'kimi-coding'
                          ? t('kimiCodingHint')
                          : row.provider === 'stepfun'
                            ? t('stepfunHint')
                            : row.provider === 'stepfun-plan'
                              ? t('stepfunPlanHint')
                              : '';

      const handleSubmit = async (e) => {
        e.preventDefault();
        setFeedback(null);
        const payload = isAntigravity
          ? {
              kind: 'grant',
              agyPath: agyPath.trim() || undefined,
              proxyUrl: proxyUrl.trim() || undefined,
            }
          : isOpenDesign
            ? {
                kind: 'grant',
                velaPath: velaPath.trim() || undefined,
                workspaceId: workspaceId.trim() || undefined,
                modelId: modelId.trim() || undefined,
              }
          : mode === 'grant'
            ? {
                kind: 'grant',
                accessKey: accessKey || undefined,
                secretKey: secretKey || undefined,
                region: region || undefined,
                baseUrl: baseUrl || undefined,
              }
            : {
                kind: 'api-key',
                key: apiKey || undefined,
                baseUrl: baseUrl || undefined,
              };
        try {
          await onSave(row.provider, payload);
          setApiKey('');
          setAccessKey('');
          setSecretKey('');
          setFeedback({ ok: true, text: isEnabled ? t('savedSuccess') : t('savedDisabledSuccess') });
        } catch (err) {
          setFeedback({ ok: false, text: err.message });
        }
      };

      const handleClear = async () => {
        setFeedback(null);
        try {
          await onClear(row.provider);
          setApiKey('');
          setAccessKey('');
          setSecretKey('');
          setBaseUrl('');
          setAgyPath('');
          setProxyUrl('');
          setVelaPath('');
          setWorkspaceId('');
          setModelId('');
          setFeedback({ ok: true, text: t('clearedSuccess') });
        } catch (err) {
          setFeedback({ ok: false, text: err.message });
        }
      };

      const detailEntries = row.detail && typeof row.detail === 'object' ? Object.entries(row.detail) : [];
      const placeholder = cfg?.configured && cfg?.kind === mode ? t('configuredPlaceholder') : t('enterKeyPlaceholder');

      return h(
        'div',
        { className: 'bh-drawer' },
        h(
          'div',
          { className: 'bh-form-actions' },
          h(
            'button',
            {
              type: 'button',
              className: 'bh-btn',
              disabled: busy || !cfg?.configured || !isEnabled,
              onClick: () => onRefreshOne(row.provider),
            },
            t('refreshOne'),
          ),
          !isEnabled && h('span', { className: 'bh-meta' }, t('queryDisabledHint')),
          row.latencyMs !== undefined &&
            h('span', { className: 'bh-meta' }, `${row.latencyMs} ms`),
          row.error?.message && row.error?.code !== 'DISABLED' &&
            h('span', { className: 'bh-amount-error', style: { maxWidth: 'none', whiteSpace: 'normal' } }, row.error.message),
        ),
        detailEntries.length > 0 &&
          h(
            'div',
            null,
            h('p', { className: 'bh-section-title', style: { marginBottom: '6px' } }, t('detail')),
            h(
              'div',
              { className: 'bh-detail-grid' },
              detailEntries.map(([k, v]) =>
                h(
                  'div',
                  { key: k, className: 'bh-detail-cell' },
                  h('span', { className: 'bh-detail-k' }, k),
                  h('span', { className: 'bh-detail-v' }, String(v)),
                ),
              ),
            ),
          ),
        h(
          'form',
          { className: 'bh-form', onSubmit: handleSubmit },
          h('p', { className: 'bh-section-title' }, t('credentials')),
          supportsBoth &&
            h(
              'div',
              { className: 'bh-presets' },
              h('span', { className: 'bh-label' }, `${t('mode')}:`),
              h(
                'button',
                {
                  type: 'button',
                  className: 'bh-pill',
                  style: mode === 'api-key' ? { borderColor: 'var(--dsw-alias-border-selected)', fontWeight: 600 } : undefined,
                  onClick: () => setMode('api-key'),
                },
                t('modeApiKey'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'bh-pill',
                  style: mode === 'grant' ? { borderColor: 'var(--dsw-alias-border-selected)', fontWeight: 600 } : undefined,
                  onClick: () => setMode('grant'),
                },
                t('modeAkSk'),
              ),
            ),
          isAntigravity
            ? h(
                React.Fragment,
                null,
                h(
                  'div',
                  { className: 'bh-field' },
                  h('label', { className: 'bh-label' }, t('agyPathLabel')),
                  h('input', {
                    className: 'bh-input',
                    type: 'text',
                    value: agyPath,
                    placeholder: t('agyPathPlaceholder'),
                    onChange: (e) => setAgyPath(e.target.value),
                  }),
                ),
                h(
                  'div',
                  { className: 'bh-field' },
                  h('label', { className: 'bh-label' }, t('proxyUrlLabel')),
                  h('input', {
                    className: 'bh-input',
                    type: 'text',
                    value: proxyUrl,
                    placeholder: t('proxyUrlPlaceholder'),
                    onChange: (e) => setProxyUrl(e.target.value),
                  }),
                ),
              )
            : isOpenDesign
              ? h(
                  React.Fragment,
                  null,
                  h(
                    'div',
                    { className: 'bh-field' },
                    h('label', { className: 'bh-label' }, t('velaPathLabel')),
                    h('input', {
                      className: 'bh-input',
                      type: 'text',
                      value: velaPath,
                      placeholder: t('velaPathPlaceholder'),
                      onChange: (e) => setVelaPath(e.target.value),
                    }),
                  ),
                  h(
                    'div',
                    { className: 'bh-field' },
                    h('label', { className: 'bh-label' }, t('workspaceIdLabel')),
                    h('input', {
                      className: 'bh-input',
                      type: 'text',
                      value: workspaceId,
                      placeholder: t('workspaceIdPlaceholder'),
                      onChange: (e) => setWorkspaceId(e.target.value),
                    }),
                  ),
                  h(
                    'div',
                    { className: 'bh-field' },
                    h('label', { className: 'bh-label' }, t('modelIdLabel')),
                    h('input', {
                      className: 'bh-input',
                      type: 'text',
                      value: modelId,
                      onChange: (e) => setModelId(e.target.value),
                    }),
                  ),
                )
            : mode === 'api-key'
            ? h(
                'div',
                { className: 'bh-field' },
                h('label', { className: 'bh-label' }, t('apiKey')),
                h(
                  'div',
                  { className: 'bh-input-wrap' },
                  h('input', {
                    className: 'bh-input',
                    type: showSecrets ? 'text' : 'password',
                    value: apiKey,
                    autoComplete: 'off',
                    placeholder,
                    onChange: (e) => setApiKey(e.target.value),
                  }),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'bh-btn',
                      onClick: () => setShowSecrets((s) => !s),
                    },
                    showSecrets ? t('hideSecret') : t('showSecret'),
                  ),
                ),
              )
            : h(
                React.Fragment,
                null,
                h(
                  'div',
                  { className: 'bh-field' },
                  h('label', { className: 'bh-label' }, row.provider === 'hunyuan' ? t('secretId') : t('accessKey')),
                  h('input', {
                    className: 'bh-input',
                    type: showSecrets ? 'text' : 'password',
                    value: accessKey,
                    autoComplete: 'off',
                    placeholder,
                    onChange: (e) => setAccessKey(e.target.value),
                  }),
                ),
                h(
                  'div',
                  { className: 'bh-field' },
                  h('label', { className: 'bh-label' }, row.provider === 'hunyuan' ? t('secretKey') : t('secretKey')),
                  h(
                    'div',
                    { className: 'bh-input-wrap' },
                    h('input', {
                      className: 'bh-input',
                      type: showSecrets ? 'text' : 'password',
                      value: secretKey,
                      autoComplete: 'off',
                      placeholder,
                      onChange: (e) => setSecretKey(e.target.value),
                    }),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'bh-btn',
                        onClick: () => setShowSecrets((s) => !s),
                      },
                      showSecrets ? t('hideSecret') : t('showSecret'),
                    ),
                  ),
                ),
                isVolc &&
                  h(
                    'div',
                    { className: 'bh-field' },
                    h('label', { className: 'bh-label' }, t('region')),
                    h('input', {
                      className: 'bh-input',
                      type: 'text',
                      value: region,
                      placeholder: 'cn-beijing',
                      onChange: (e) => setRegion(e.target.value),
                    }),
                  ),
              ),
          !isAntigravity && mode === 'api-key' &&
            h(
              'div',
              { className: 'bh-field' },
              h('label', { className: 'bh-label' }, t('baseUrl')),
              h('input', {
                className: 'bh-input',
                type: 'text',
                value: baseUrl,
                placeholder: cfg?.defaultOrigin || '',
                onChange: (e) => setBaseUrl(e.target.value),
              }),
              presets &&
                h(
                  'div',
                  { className: 'bh-presets' },
                  presets.map((p) =>
                    h(
                      'button',
                      {
                        key: p.value,
                        type: 'button',
                        className: 'bh-pill',
                        onClick: () => setBaseUrl(p.value),
                      },
                      p.label,
                    ),
                  ),
                ),
            ),
          hintText && h('div', { className: 'bh-hint' }, hintText),
          h(
            'div',
            { className: 'bh-form-actions' },
            h(
              'button',
              { type: 'submit', className: 'bh-btn bh-btn-primary', disabled: busy },
              busy ? t('saving') : t('saveAndTest'),
            ),
            cfg?.configured && !(isAntigravity && cfg?.autoDetected) &&
              h(
                'button',
                { type: 'button', className: 'bh-btn bh-btn-danger', disabled: busy, onClick: handleClear },
                busy ? t('clearing') : isAntigravity ? t('resetToAuto') : t('clear'),
              ),
            feedback &&
              h(
                'span',
                {
                  className: 'bh-meta',
                  style: {
                    color: feedback.ok
                      ? 'var(--dsw-alias-state-success-primary)'
                      : 'var(--dsw-alias-state-error-primary)',
                  },
                },
                feedback.text,
              ),
          ),
        ),
      );
    }

    const SCHEDULE_PRESETS = [5, 15, 30, 60];

    function ScheduleBar({ schedule, t, onUpdate, busy }) {
      const enabled = Boolean(schedule?.enabled);
      const currentMinutes = schedule?.intervalMinutes ?? 30;
      const [draftMinutes, setDraftMinutes] = useState(String(currentMinutes));

      useEffect(() => {
        setDraftMinutes(String(currentMinutes));
      }, [currentMinutes]);

      const parsedDraft = Number(draftMinutes);
      const isValidDraft =
        Number.isInteger(parsedDraft) &&
        parsedDraft >= (schedule?.minIntervalMinutes ?? 1) &&
        parsedDraft <= (schedule?.maxIntervalMinutes ?? 1440);

      const statusParts = [];
      if (schedule?.running) {
        statusParts.push(t('scheduleRunning'));
      } else if (enabled && schedule?.nextRunAt) {
        statusParts.push(t('scheduleNextRun', { n: currentMinutes, time: formatTime(schedule.nextRunAt) }));
      } else {
        statusParts.push(t('scheduleOff'));
      }
      if (schedule?.lastRunAt) {
        statusParts.push(t('scheduleLastRun', { time: formatTime(schedule.lastRunAt) }));
      }

      const handleApplyCustom = (e) => {
        e.preventDefault();
        if (!isValidDraft || busy) return;
        onUpdate({ intervalMinutes: parsedDraft });
      };

      return h(
        'div',
        { className: 'bh-schedule' },
        h(
          'div',
          { className: 'bh-schedule-group' },
          h(
            'button',
            {
              type: 'button',
              className: `bh-pill ${enabled ? 'bh-pill-active' : ''}`,
              disabled: busy,
              onClick: () =>
                onUpdate({
                  enabled: !enabled,
                  ...(isValidDraft ? { intervalMinutes: parsedDraft } : {}),
                }),
            },
            `${t('scheduleTitle')}：${enabled ? t('scheduleOn') : t('scheduleOff')}`,
          ),
          SCHEDULE_PRESETS.map((mins) =>
            h(
              'button',
              {
                key: mins,
                type: 'button',
                className: `bh-pill ${currentMinutes === mins ? 'bh-pill-active' : ''}`,
                disabled: busy,
                onClick: () => {
                  setDraftMinutes(String(mins));
                  onUpdate({ intervalMinutes: mins });
                },
              },
              `${mins}${t('scheduleMinutesUnit')}`,
            ),
          ),
          h(
            'form',
            { className: 'bh-schedule-group', onSubmit: handleApplyCustom },
            h('input', {
              className: 'bh-interval-input',
              type: 'number',
              min: schedule?.minIntervalMinutes ?? 1,
              max: schedule?.maxIntervalMinutes ?? 1440,
              step: 1,
              value: draftMinutes,
              disabled: busy,
              onChange: (e) => setDraftMinutes(e.target.value),
            }),
            h('span', { className: 'bh-meta' }, t('scheduleMinutesUnit')),
            h(
              'button',
              {
                type: 'submit',
                className: 'bh-btn bh-btn-sm',
                disabled: busy || !isValidDraft || parsedDraft === currentMinutes,
              },
              t('scheduleApply'),
            ),
          ),
        ),
        h('span', { className: 'bh-meta' }, statusParts.join(' · ')),
      );
    }

    function createBalancePanel(ctx) {
      const t = ctx.locale.bind(NS);
      return function BalancePanel() {
        const [, setLocaleTick] = useState(0);
        const [state, setState] = useState(null);
        const [expandedId, setExpandedId] = useState(null);
        const [refreshing, setRefreshing] = useState(false);
        const [busyProvider, setBusyProvider] = useState(null);
        const [togglingProvider, setTogglingProvider] = useState(null);
        const [scheduleBusy, setScheduleBusy] = useState(false);
        const [banner, setBanner] = useState(null);

        useEffect(() => ctx.locale.subscribe(() => setLocaleTick((v) => v + 1)), []);

        const loadState = useCallback(async () => {
          try {
            const next = await apiRequest('/api/balance-hub/state');
            setState(next);
          } catch (err) {
            setBanner({ error: true, text: err.message });
          }
        }, []);

        useEffect(() => {
          loadState();
          const pollMs = state?.schedule?.enabled ? 15_000 : 60_000;
          const timer = setInterval(() => {
            if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
              loadState();
            }
          }, pollMs);
          let nextTimer = null;
          if (state?.schedule?.enabled && state?.schedule?.nextRunAt) {
            const delay = Math.min(300_000, Math.max(1_500, state.schedule.nextRunAt - Date.now() + 1_200));
            nextTimer = setTimeout(() => {
              if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
                loadState();
              }
            }, delay);
          }
          return () => {
            clearInterval(timer);
            if (nextTimer !== null) clearTimeout(nextTimer);
          };
        }, [loadState, state?.schedule?.enabled, state?.schedule?.nextRunAt]);

        const handleScheduleUpdate = async (patch) => {
          setScheduleBusy(true);
          setBanner(null);
          try {
            const res = await apiRequest('/api/balance-hub/schedule', {
              method: 'PUT',
              body: JSON.stringify(patch),
            });
            if (res?.state) setState(res.state);
          } catch (err) {
            setBanner({ error: true, text: err.message });
          } finally {
            setScheduleBusy(false);
          }
        };

        const handleRefreshAll = async () => {
          if (refreshing) return;
          setRefreshing(true);
          setBanner(null);
          try {
            const next = await apiRequest('/api/balance-hub/refresh', {
              method: 'POST',
              body: JSON.stringify({}),
            });
            setState(next);
          } catch (err) {
            setBanner({
              error: true,
              text: err.status === 429 ? t('cooldownMsg') : err.message,
            });
          } finally {
            setRefreshing(false);
          }
        };

        const handleRefreshOne = async (id) => {
          setBusyProvider(id);
          setBanner(null);
          try {
            const next = await apiRequest('/api/balance-hub/refresh', {
              method: 'POST',
              body: JSON.stringify({ provider: id }),
            });
            setState(next);
          } catch (err) {
            setBanner({ error: true, text: err.message });
          } finally {
            setBusyProvider(null);
          }
        };

        const handleSave = async (id, payload) => {
          setBusyProvider(id);
          setBanner(null);
          try {
            const res = await apiRequest(`/api/balance-hub/credentials/${encodeURIComponent(id)}`, {
              method: 'PUT',
              body: JSON.stringify(payload),
            });
            if (res?.state) setState(res.state);
          } finally {
            setBusyProvider(null);
          }
        };

        const handleClear = async (id) => {
          setBusyProvider(id);
          setBanner(null);
          try {
            const res = await apiRequest(`/api/balance-hub/credentials/${encodeURIComponent(id)}`, {
              method: 'DELETE',
            });
            if (res?.state) setState(res.state);
          } finally {
            setBusyProvider(null);
          }
        };

        const handleToggleProvider = async (id, nextEnabled) => {
          setTogglingProvider(id);
          setBanner(null);
          try {
            const res = await apiRequest('/api/balance-hub/preferences', {
              method: 'PUT',
              body: JSON.stringify({ provider: id, enabled: nextEnabled }),
            });
            if (res?.state) setState(res.state);
          } catch (err) {
            setBanner({ error: true, text: err.message });
          } finally {
            setTogglingProvider(null);
          }
        };

        const providers = state?.providers ?? [];
        const configuredMap = Object.fromEntries((state?.configured ?? []).map((c) => [c.id, c]));
        const configuredCount = (state?.configured ?? []).filter((c) => c.configured).length;
        const enabledCount = providers.filter((p) => p.enabled !== false && p.status !== 'unsupported').length;
        const latestFetched = providers.reduce((max, p) => (p.fetchedAt && p.fetchedAt > max ? p.fetchedAt : max), 0);

        return h(
          'div',
          { className: 'bh-root' },
          h('style', null, PANEL_STYLES),
          h(
            'div',
            { className: 'bh-container' },
            h(
              'div',
              { className: 'bh-header' },
              h('h2', { className: 'bh-title' }, t('title')),
              h(
                'div',
                { className: 'bh-actions' },
                h(
                  'span',
                  { className: 'bh-meta' },
                  latestFetched ? t('lastUpdated', { time: formatTime(latestFetched) }) : t('notQueriedYet'),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'bh-btn bh-btn-primary',
                    disabled: refreshing,
                    onClick: handleRefreshAll,
                  },
                  refreshing ? t('refreshing') : `↻ ${t('refresh')}`,
                ),
              ),
            ),
            banner &&
              h(
                'div',
                { className: `bh-banner ${banner.error ? 'bh-banner-error' : ''}` },
                banner.text,
              ),
            state &&
              h(
                'div',
                { className: 'bh-summary' },
                h(
                  'div',
                  { className: 'bh-summary-left' },
                  h('span', { className: 'bh-meta' }, t('totalCny')),
                  h('span', { className: 'bh-summary-total' }, formatAmount('CNY', state.summary?.totalBalanceCny ?? 0)),
                  h('span', { className: 'bh-meta' }, t('summaryNote')),
                ),
                h(
                  'span',
                  { className: 'bh-meta' },
                  `${t('configuredCount', { n: configuredCount, total: providers.length || 17 })} · ${t('enabledCount', { n: enabledCount, total: providers.length || 17 })}`,
                ),
              ),
            state &&
              (state.summary?.todaySpendCount ?? 0) > 0 &&
              h(
                'div',
                { className: 'bh-summary-spend' },
                h('span', { className: 'bh-meta' }, t('todaySpendCny')),
                h('span', { className: 'bh-summary-spend-value' }, formatSpendCompact('CNY', state.summary?.todaySpendCny ?? 0)),
                (state.summary?.todaySpendUsd ?? 0) > 0 &&
                  h(
                    React.Fragment,
                    null,
                    h('span', { className: 'bh-summary-spend-sep' }, '|'),
                    h('span', { className: 'bh-meta' }, t('todaySpendUsd')),
                    h('span', { className: 'bh-summary-spend-value' }, formatSpendCompact('USD', state.summary.todaySpendUsd)),
                  ),
                h('span', { className: 'bh-meta' }, `· ${t('todaySpendNote')}`),
              ),
            state?.schedule &&
              h(ScheduleBar, {
                schedule: state.schedule,
                t,
                busy: scheduleBusy,
                onUpdate: handleScheduleUpdate,
              }),
            h(
              'div',
              { className: 'bh-list' },
              providers.map((row) => {
                const cfg = configuredMap[row.provider];
                const isOpen = expandedId === row.provider;
                const isEnabled = row.enabled !== false && cfg?.enabled !== false && row.status !== 'unsupported';
                const tone = statusTone(row, cfg, state?.thresholds);
                const dotTitle =
                  tone === 'warn'
                    ? t('dotWarnTooltip', { warn: state?.thresholds?.warnBalanceThreshold ?? 50 })
                    : tone === 'error'
                      ? t('dotErrorTooltip', { low: state?.thresholds?.lowBalanceThreshold ?? 10 })
                      : tone === 'success'
                        ? t('dotOkTooltip')
                        : '';

                const subParts = [];
                if (row.currency === 'credits' && Array.isArray(row.windows)) {
                  const wSub = formatWindowSub(row, t);
                  if (wSub) subParts.push(wSub);
                } else {
                  if (typeof row.cashBalance === 'number') subParts.push(`${t('cash')} ${row.cashBalance.toFixed(2)}`);
                  if (typeof row.grantedBalance === 'number') subParts.push(`${t('granted')} ${row.grantedBalance.toFixed(2)}`);
                  if (typeof row.frozenBalance === 'number') subParts.push(`${t('frozen')} ${row.frozenBalance.toFixed(2)}`);
                  if (typeof row.arrears === 'number' && row.arrears > 0) subParts.push(`${t('arrears')} ${row.arrears.toFixed(2)}`);
                  if (typeof row.creditLimit === 'number' && row.creditLimit > 0) subParts.push(`${t('credit')} ${row.creditLimit.toFixed(2)}`);
                }
                const subText = subParts.join(' · ');

                let rightNode;
                if (row.status === 'ok') {
                  if (row.currency === 'credits') {
                    const hasWindows = Array.isArray(row.windows) && row.windows.length > 0;
                    rightNode = h(
                      'span',
                      {
                        className: hasWindows
                          ? row.windows.length > 2
                            ? 'bh-amount-windows'
                            : 'bh-amount'
                          : 'bh-amount-muted',
                      },
                      formatWindows(row.windows, t) || t('notSubscribed'),
                    );
                  } else {
                    rightNode = h('span', { className: 'bh-amount' }, formatAmount(row.currency, row.totalBalance));
                  }
                } else if (row.status === 'unconfigured' && cfg?.configured && !row.fetchedAt) {
                  rightNode = h('span', { className: 'bh-amount-muted' }, t('pendingRefresh'));
                } else if (row.status === 'unconfigured' || row.status === 'unsupported') {
                  rightNode = h('span', { className: 'bh-amount-muted' }, t(row.status));
                } else {
                  const errLabel = t(row.status) || row.status;
                  const errMsg = row.error?.code ? `${errLabel}: ${row.error.code}` : errLabel;
                  rightNode = h('span', { className: 'bh-amount-error', title: row.error?.message || errMsg }, errMsg);
                }

                // Per-account "today's spend" badge: shown for money accounts whose provider reports spend.
                let spendNode = null;
                if (row.status === 'ok' && row.currency !== 'credits') {
                  if (typeof row.todaySpend === 'number' && Number.isFinite(row.todaySpend)) {
                    const spendTitle = [
                      row.detail?.todaySpendSource ? `${t('todaySpend')}: ${row.detail.todaySpendSource}` : '',
                      typeof row.detail?.todayBillCount === 'number' ? `${row.detail.todayBillCount} 条账单` : '',
                      row.detail?.todaySpendNote ? String(row.detail.todaySpendNote) : '',
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    spendNode = h(
                      'span',
                      {
                        className: `bh-spend-badge ${row.todaySpend === 0 ? 'bh-spend-badge-zero' : ''}`,
                        title: spendTitle || t('todaySpend'),
                      },
                      `${t('todaySpend')} ${formatSpendCompact(row.currency, row.todaySpend)}`,
                    );
                  } else if (String(row.detail?.todaySpendSource || '').includes('快照')) {
                    spendNode = h(
                      'span',
                      {
                        className: 'bh-spend-badge bh-spend-badge-na',
                        title: row.detail?.todaySpendNote ? String(row.detail.todaySpendNote) : t('todaySpendPending'),
                      },
                      t('todaySpendPending'),
                    );
                  } else if (row.currency === 'CNY' || row.currency === 'USD') {
                    spendNode = h(
                      'span',
                      {
                        className: 'bh-spend-badge bh-spend-badge-na',
                        title: row.detail?.todaySpendError ? String(row.detail.todaySpendError) : t('todaySpendUnavailable'),
                      },
                      `${t('todaySpend')} —`,
                    );
                  }
                }

                return h(
                  'div',
                  { key: row.provider, className: `bh-item ${isEnabled ? '' : 'bh-item-disabled'}` },
                  h(
                    'div',
                    { className: 'bh-row-wrap' },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'bh-row',
                        'aria-expanded': isOpen,
                        onClick: () => setExpandedId(isOpen ? null : row.provider),
                      },
                      h(
                        'div',
                        { className: 'bh-row-left' },
                        h('span', { className: `bh-dot bh-dot-${tone}`, title: dotTitle || undefined }),
                        h(
                          'div',
                          { className: 'bh-name-col' },
                          h(
                            'div',
                            { className: 'bh-name-line' },
                            h('span', { className: 'bh-name' }, row.label),
                            row.detail?.planType && h('span', { className: 'bh-tag' }, row.detail.planType),
                            row.detail?.mode && h('span', { className: 'bh-tag' }, row.detail.mode),
                            cfg?.autoDetected && h('span', { className: 'bh-tag' }, t('autoLinked')),
                          ),
                          subText && h('span', { className: 'bh-sub' }, subText),
                        ),
                      ),
                      h(
                        'div',
                        { className: 'bh-row-right' },
                        spendNode,
                        rightNode,
                        !cfg?.configured &&
                          isEnabled &&
                          !isOpen &&
                          h('span', { className: 'bh-tag' }, t('configure')),
                        h('span', { className: 'bh-chevron' }, isOpen ? '⌄' : '›'),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'bh-switch-cell' },
                      h(
                        'button',
                        {
                          type: 'button',
                          role: 'switch',
                          'aria-checked': isEnabled,
                          'aria-label': `${row.label}: ${isEnabled ? t('toggleQueryOff') : t('toggleQueryOn')}`,
                          title: isEnabled ? t('toggleQueryOff') : t('toggleQueryOn'),
                          className: `bh-switch ${isEnabled ? 'bh-switch-on' : ''}`,
                          disabled: togglingProvider === row.provider,
                          onClick: () => handleToggleProvider(row.provider, !isEnabled),
                        },
                        h('span', { className: 'bh-switch-thumb' }),
                      ),
                    ),
                  ),
                  isOpen &&
                    h(ProviderDrawer, {
                      row,
                      cfg,
                      isEnabled,
                      t,
                      busy: busyProvider === row.provider,
                      onSave: handleSave,
                      onClear: handleClear,
                      onRefreshOne: handleRefreshOne,
                    }),
                );
              }),
            ),
            h('div', { className: 'bh-hint' }, t('codingPlanNote')),
          ),
        );
      };
    }

    return {
      inject: ['slots', 'locale', 'layout'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-balance-hub: dictionaries');
        const t = ctx.locale.bind(NS);
        const BalancePanel = createBalancePanel(ctx);

        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: PANEL_ID, order: 20, label: () => t('panel'), locale: NS },
            PanelIcon,
          ),
        );

        ctx.slots.inject('main', () =>
          ctx.slots.register(
            { name: 'main', key: PANEL_ID, locale: NS },
            BalancePanel,
          ),
        );
      },
    };
  },
});
