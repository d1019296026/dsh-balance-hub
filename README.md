# dsh-balance-hub (余额总览)

在 DeepSeek Harness（DSH）侧栏「余额」面板与 Agent 工具 `balance_query` 中，集中查询 11 家 AI 供应商的账户充值余额、**今日消费**与 Plan 套餐配额（共 17 个条目），并支持可自定义分钟间隔的定时刷新：

- **DeepSeek**（API Key）
- **智谱 API** & **智谱 Coding Plan**（可分别配置同时显示）
- **MiniMax API**（`sk-api-*`）& **MiniMax Coding Plan**（`sk-cp-*`，可分别配置同时显示）
- **Kimi API** & **Kimi Coding Plan**（可分别配置同时显示）
- **阶跃星辰 API** & **阶跃星辰 Step Plan**（可分别配置同时显示；Step Plan 展示 Credit 月池/额度桶）
- **OpenDesign 钱包** & **OpenDesign Coding Plan**（通过桌面端自带的官方 `vela` CLI 读取，复用桌面端登录态，不保存任何密钥）
  - 需先安装并登录 OpenDesign 桌面端；`vela` 会从自定义路径、配置项 `opendesignCliBin`、环境变量 `OPENDESIGN_VELA_PATH`、Windows 卸载注册表的安装位置、默认安装目录与 PATH 依次查找。
  - 钱包行读取 `vela billing summary --format json`（余额 + 官方今日消费 `todayConsumedUsd`）。
  - Plan 行读取 `vela billing preflight --workspace-id <id> --format json`，**必须填写工作空间 ID**：官方 CLI 的 `team-projects` / `team-catalog` 都以工作空间 ID 为必填输入，无法枚举，因此插件不做猜测，缺失时显示未配置。
  - 读不到就失败关闭：未安装、未登录、CLI 版本过旧分别给出提示，绝不伪造 0 额度。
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
6. 在新对话中可直接让智能体查询各账户余额、今日消费与配额（内部调用 `balance_query` 工具）。

## 今日消费统计

面板每行右侧的「今日」徽标显示该账户当天消费金额（按账户币种），顶部汇总条分别累加 CNY / USD 今日消费。各平台数据来源与时效如下：

| 供应商 | 数据来源 | 时效 |
|---|---|---|
| 智谱 API | `query-customer-account-report` 的 `todaySpendAmount` | 实时 |
| 小米 MiMo | `GET /v1/platform/billing/daily`（UTC 自然日） | 实时 |
| 字节火山 API | 费用中心 `ListBill`（按上海日筛选，仅按量计费消费项） | 账单可能有小时级延迟 |
| 腾讯混元 | 计费 `DescribeCostDetail`（按上海日，折后价 `RealCost`） | 小时级延迟 |
| 阿里百炼 | BSS `QueryAccountBill`（`Granularity=DAILY`，应付金额 `PretaxAmount`） | 账单延迟约 24 小时，当日可能显示 0 |
| OpenDesign 钱包 | `vela billing summary` 的 `todayConsumedUsd` | 实时 |
| DeepSeek / MiniMax API / Kimi API / 阶跃星辰 API / 智谱国际站 | 官方未提供日消费接口 | 按同日两次新鲜查询的余额差值估算 |
| 智谱国内 API（`todaySpendAmount` 缺失时） | 原生字段不可用 | 自动降级为同日余额差值估算 |
| 各 Coding Plan / Step Plan / Antigravity | 额度型账户，无货币消费口径 | 不展示 |

> 消费统计为**附加信息**：若某平台的消费接口调用失败，余额仍会正常显示，鼠标悬停「今日 —」徽标可查看脱敏后的失败原因。
>
> **同日差值估算规则**：DeepSeek、MiniMax API、Kimi API、阶跃星辰 API 与智谱国际站没有日消费接口，插件会在每个上海自然日保存第一条新鲜余额作为基线；同日再次刷新后显示 `上次余额 - 当前余额`，并累计当天后续差值。缓存命中不算新样本；跨天、切换 Key/账号或币种会重新建立基线。若余额增加（充值/退款），不显示负数，而是重置基线并提示「待采样」。快照保存在 `~/.dsh/balance-hub-spend-snapshots.json`，只保存凭据指纹，不保存原始 Key。

## 常见问题：某个账户显示「网络错误: TLS_CERT_UNTRUSTED」

这**不是**供应商故障，而是本机有软件在做 HTTPS 中间人扫描（最常见是**卡巴斯基 / ESET 等杀毒软件的「加密连接扫描」**，也可能是 Clash 等代理的 MITM 功能）。

现象特征：
- 面板个别账户报「网络错误: TLS_CERT_UNTRUSTED」，其他账户正常；
- 浏览器和 `curl` 访问同一接口正常，只有 DSH 里失败；
- 原因是杀毒软件把自己的根证书装进了 **Windows 证书库**（所以浏览器信任），而 Node.js 只信任自带的 Mozilla 根证书列表，不认识它，于是报 `SELF_SIGNED_CERT_IN_CHAIN`。

两种解决办法（任选其一）：

**方法一（推荐，不动安全设置）**：把该根证书加进 Node 的信任链
1. 从 Windows 证书库导出该根证书为 PEM。也可直接运行下面的 PowerShell，把所有非公共 CA 中的杀毒软件根证书导出：
   ```powershell
   $cert = Get-ChildItem Cert:\CurrentUser\Root | Where-Object { $_.Subject -like '*Kaspersky*' -or $_.Subject -like '*ESET*' } | Select-Object -First 1
   [IO.File]::WriteAllText("$env:USERPROFILE\.dsh\av-root.pem", "-----BEGIN CERTIFICATE-----`n" + [Convert]::ToBase64String($cert.RawData,'InsertLineBreaks') + "`n-----END CERTIFICATE-----`n", [Text.Encoding]::ASCII)
   ```
2. 设置环境变量并重启 DSH：
   ```powershell
   setx NODE_EXTRA_CA_CERTS "%USERPROFILE%\.dsh\av-root.pem"
   ```
   `NODE_EXTRA_CA_CERTS` 是**追加**信任，不会关闭证书校验，安全。

**方法二**：在杀毒软件里对该域名关闭「加密连接扫描」/ 加入排除项，或在代理中把该域名设为 DIRECT、关闭 MITM（TLS 解密）。

> 请不要用 `NODE_TLS_REJECT_UNAUTHORIZED=0` 之类的方式绕过证书校验——那会让所有请求失去防中间人保护。

## 安全与权限建议

- 定时查询默认为关闭；开启后将按设定间隔自动刷新，插件停用或关闭开关后立即停止。
- **腾讯混元**与**字节火山**（以及阿里百炼 AK/SK 模式）使用的是云账号访问密钥，建议创建**仅含计费只读权限**的子账号：
  - 腾讯云：`QCloudFinanceReadOnlyAccess`
  - 火山引擎：`BillingReadOnly`
  - 阿里云：`AliyunBSSReadOnlyAccess`（或 `bss:DescribeAcccount`）
- 本插件仅允许向各供应商受信任官方域名发起请求，拒绝 HTTP 重定向。
