# dsh-balance-hub (余额总览)

在 DeepSeek Harness（DSH）侧栏「余额」面板与 Agent 工具 `balance_query` 中，集中查询 8 家 AI 供应商的账户充值余额与 Coding Plan 套餐配额（共 12 个条目）：

- **DeepSeek**（API Key）
- **智谱 API** & **智谱 Coding Plan**（可分别配置同时显示）
- **MiniMax API**（`sk-api-*`）& **MiniMax Coding Plan**（`sk-cp-*`，可分别配置同时显示）
- **Kimi API** & **Kimi Coding Plan**（可分别配置同时显示）
- **阿里百炼**（阿里云费用中心 OpenAPI `QueryAccountBalance`，使用 RAM AK / SK；百炼 Coding Plan 官方无额度查询 API）
- **腾讯混元**（腾讯云计费 OpenAPI `DescribeAccountBalance`，使用 SecretId / SecretKey）
- **字节火山 API**（费用中心 `QueryBalanceAcct`，AK / SK）& **字节火山 Coding Plan**（方舟 `GetCodingPlanUsage`，AK / SK）
- **小米 MiMo**（API Key）

## 安装与使用

1. 在 DSH 中打开 **Plugins → Add plugin**，选择本插件目录 `dsh-balance-hub`。
2. 启用后，左侧栏会出现「余额」图标，点击打开面板。
3. 展开对应供应商行即可录入凭据并点击「保存并测试」。所有密钥存储在 DSH 凭据库（`balance-hub/<provider>`）中，不会写入配置文件或日志，也不会通过 HTTP 接口或工具结果返回。
4. 在新对话中可直接让智能体查询各账户余额（内部调用 `balance_query` 工具）。

## 安全与权限建议

- 所有出站请求仅在打开/手动刷新面板或调用 `balance_query` 时触发，无后台定时轮询。
- **腾讯混元**与**字节火山**（以及阿里百炼 AK/SK 模式）使用的是云账号访问密钥，建议创建**仅含计费只读权限**的子账号：
  - 腾讯云：`QCloudFinanceReadOnlyAccess`
  - 火山引擎：`BillingReadOnly`
  - 阿里云：`AliyunBSSReadOnlyAccess`（或 `bss:DescribeAcccount`）
- 本插件仅允许向各供应商受信任官方域名发起请求，拒绝 HTTP 重定向。
