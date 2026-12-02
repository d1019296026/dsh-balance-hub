# dsh-balance-hub (余额总览)

在 DeepSeek Harness（DSH）侧栏「余额」面板与 Agent 工具 `balance_query` 中，集中查询 9 家 AI 供应商的账户充值余额与 Plan 套餐配额（共 13 个条目），并支持可自定义分钟间隔的定时刷新：

- **DeepSeek**（API Key）
- **智谱 API** & **智谱 Coding Plan**（可分别配置同时显示）
- **MiniMax API**（`sk-api-*`）& **MiniMax Coding Plan**（`sk-cp-*`，可分别配置同时显示）
- **Kimi API** & **Kimi Coding Plan**（可分别配置同时显示）
- **阿里百炼**（阿里云费用中心 OpenAPI `QueryAccountBalance`，使用 RAM AK / SK；百炼 Coding Plan 官方无额度查询 API）
- **腾讯混元**（腾讯云计费 OpenAPI `DescribeAccountBalance`，使用 SecretId / SecretKey）
- **字节火山 API**（费用中心 `QueryBalanceAcct`，AK / SK）& **字节火山 Coding Plan**（方舟 `GetCodingPlanUsage`，AK / SK）
- **小米 MiMo**（API Key）
- **谷歌 Antigravity**（直接调用官方 `agy -p /usage --output-format json` 获取 Gemini / Argon / Claude 5h & 7d 配额，不依赖第三方插件）

## 安装与使用

```bash
# 通过 DSH CLI 安装（npm 包）
dsh plugin add dsh-balance-hub
```

1. 在 DSH 中打开 **Plugins → Add plugin**，输入 npm 包名 `dsh-balance-hub`、GitHub 仓库 `https://github.com/d1019296026/dsh-balance-hub` 或本地目录 `dsh-balance-hub`。
2. 启用后，左侧栏会出现「余额」图标，点击打开面板。
3. 展开对应供应商行即可录入凭据并点击「保存并测试」（谷歌 Antigravity 会自动检测本机官方 `agy` CLI）。所有密钥存储在 DSH 凭据库（`balance-hub/<provider>`）中，不会写入配置文件或日志，也不会通过 HTTP 接口或工具结果返回。
4. 每个账户行右侧都提供独立的**查询开关**，可按需开启或关闭该账户的查询（状态持久化在 `~/.dsh/balance-hub-preferences.json`）；关闭后不删除凭据，刷新全部、定时查询与 `balance_query` 工具均会自动跳过。
5. 在面板顶部可开启或关闭**定时查询**，支持 5 / 15 / 30 / 60 分钟快捷预设或 1–1440 分钟自定义间隔，配置保存在 `~/.dsh/balance-hub-schedule.json`。
6. 在新对话中可直接让智能体查询各账户余额与配额（内部调用 `balance_query` 工具）。

## 安全与权限建议

- 定时查询默认为关闭；开启后将按设定间隔自动刷新，插件停用或关闭开关后立即停止。
- **腾讯混元**与**字节火山**（以及阿里百炼 AK/SK 模式）使用的是云账号访问密钥，建议创建**仅含计费只读权限**的子账号：
  - 腾讯云：`QCloudFinanceReadOnlyAccess`
  - 火山引擎：`BillingReadOnly`
  - 阿里云：`AliyunBSSReadOnlyAccess`（或 `bss:DescribeAcccount`）
- 本插件仅允许向各供应商受信任官方域名发起请求，拒绝 HTTP 重定向。
