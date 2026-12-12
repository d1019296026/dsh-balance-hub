import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ADAPTERS } from '../host/adapters/index.js';
import { parseAgyUsageOutput } from '../host/adapters/antigravity.js';
import { fetchJson } from '../host/http.js';
import { PROVIDER_ORDER } from '../host/providers.js';
import { createPreferences } from '../host/preferences.js';
import { createRegistry } from '../host/registry.js';
import { registerRoutes } from '../host/routes.js';
import { clampIntervalMinutes, createScheduler } from '../host/scheduler.js';
import { redact, resolveBaseUrl, summarize } from '../host/result.js';
import { aliyunRpcUrl } from '../host/sign/aliyun-rpc.js';
import { tc3Sign } from '../host/sign/tc3.js';
import { deriveVolcSigningKey, volcSign } from '../host/sign/volc.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function runSignTests() {
  // Volcengine official signature test vectors (date: 20250329, region: cn-beijing, service: billing)
  const testSecret = 'WkRZeE1EQmxPVGhsWWpWak5HVmtNbUUxTXpZeU9UVXlOMlE1TmpZeVlqTQ==';
  const { kDate, kRegion, kService, kSigning } = deriveVolcSigningKey({
    secretKey: testSecret,
    date: '20250329',
    region: 'cn-beijing',
    service: 'billing',
  });
  assert.equal(kDate.toString('hex'), '069b1da2ba9c0ecbd8e8aaf2a5742696ebc22f3fe95a649983d31b433ba94ff3');
  assert.equal(kRegion.toString('hex'), '2f41e8c797f1f0200484c9b0986f89cb371bf44d51e37ca7ad0e12dcbbd83cfd');
  assert.equal(kService.toString('hex'), '2d9caf568d4a1bd052daf42378d281e7f3233c7110dd6849988bd17fd5423777');
  assert.equal(kSigning.toString('hex'), 'b491ed164936de3bb06c1eb23326aa9587b5aaa6a4e02144b9d523bbebb7ca9f');

  const signedVolc = volcSign({
    accessKey: 'AKLT_TEST_123456',
    secretKey: testSecret,
    host: 'billing.volcengineapi.com',
    action: 'QueryBalanceAcct',
    version: '2022-01-01',
    now: new Date('2025-03-29T18:09:37.000Z'),
  });
  assert.equal(signedVolc.url, 'https://billing.volcengineapi.com/?Action=QueryBalanceAcct&Version=2022-01-01');
  assert.equal(signedVolc.headers['X-Date'], '20250329T180937Z');
  assert.match(
    signedVolc.headers.Authorization,
    /^HMAC-SHA256 Credential=AKLT_TEST_123456\/20250329\/cn-beijing\/billing\/request, SignedHeaders=content-type;host;x-content-sha256;x-date, Signature=[a-f0-9]{64}$/,
  );

  // Tencent TC3 signing structure
  const signedTc3 = tc3Sign({
    secretId: 'AKID_TEST_123',
    secretKey: 'SECRET_KEY_ABC',
    service: 'billing',
    host: 'billing.tencentcloudapi.com',
    action: 'DescribeAccountBalance',
    version: '2018-07-09',
    payload: '{"TempCredit":true}',
    timestamp: 1743271777,
  });
  assert.equal(signedTc3.headers['X-TC-Action'], 'DescribeAccountBalance');
  assert.equal(signedTc3.headers['X-TC-Version'], '2018-07-09');
  assert.equal(signedTc3.headers['X-TC-Timestamp'], '1743271777');
  assert.match(
    signedTc3.headers.Authorization,
    /^TC3-HMAC-SHA256 Credential=AKID_TEST_123\/\d{4}-\d{2}-\d{2}\/billing\/tc3_request, SignedHeaders=content-type;host;x-tc-action, Signature=[a-f0-9]{64}$/,
  );

  // Aliyun RPC signing structure + deterministic HMAC-SHA1 Signature verification
  const rpcUrl = aliyunRpcUrl({
    accessKey: 'LTAI_TEST_KEY',
    secretKey: 'ALI_TEST_SECRET',
    action: 'QueryAccountBalance',
    version: '2017-12-14',
    timestamp: '2025-03-29T18:09:37Z',
    nonce: 'fixed-nonce-1234',
  });
  const parsedRpc = new URL(rpcUrl);
  assert.equal(parsedRpc.origin, 'https://business.aliyuncs.com');
  assert.equal(parsedRpc.searchParams.get('Action'), 'QueryAccountBalance');
  assert.equal(parsedRpc.searchParams.get('Version'), '2017-12-14');
  assert.equal(parsedRpc.searchParams.get('SignatureMethod'), 'HMAC-SHA1');
  assert.equal(parsedRpc.searchParams.get('SignatureNonce'), 'fixed-nonce-1234');
  assert.ok(parsedRpc.searchParams.get('Signature'));
  // Check sorted canonical string HMAC-SHA1
  const expectedParams = [
    ['AccessKeyId', 'LTAI_TEST_KEY'],
    ['Action', 'QueryAccountBalance'],
    ['Format', 'JSON'],
    ['SignatureMethod', 'HMAC-SHA1'],
    ['SignatureNonce', 'fixed-nonce-1234'],
    ['SignatureVersion', '1.0'],
    ['Timestamp', '2025-03-29T18:09:37Z'],
    ['Version', '2017-12-14'],
  ];
  const canonical = expectedParams
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  const expectedSig = createHmac('sha1', 'ALI_TEST_SECRET&')
    .update(`GET&%2F&${encodeURIComponent(canonical)}`, 'utf8')
    .digest('base64');
  assert.equal(parsedRpc.searchParams.get('Signature'), expectedSig);
}

async function runAdapterTests() {
  const makeCtx = (responder) => ({
    timeoutMs: 5000,
    maxBytes: 262144,
    signal: undefined,
    sign: { tc3Sign, volcSign, aliyunRpcUrl },
    fetchJson: responder,
  });

  // 1. DeepSeek
  {
    const res = await ADAPTERS.deepseek.query(
      { kind: 'api-key', key: 'sk-deepseek-fake-12345678901234567890' },
      makeCtx(async (url) => {
        assert.equal(url, 'https://api.deepseek.com/user/balance');
        return {
          status: 200,
          json: {
            is_available: true,
            balance_infos: [
              { currency: 'USD', total_balance: '0.00', granted_balance: '0.00', topup_balance: '0.00' },
              { currency: 'CNY', total_balance: '110.00', granted_balance: '10.00', topup_balance: '100.00' },
            ],
          },
        };
      }),
    );
    assert.equal(res.status, 'ok');
    assert.equal(res.currency, 'CNY');
    assert.equal(res.totalBalance, 110);
    assert.equal(res.cashBalance, 100);
    assert.equal(res.grantedBalance, 10);
  }

  // 2. Kimi
  {
    const res = await ADAPTERS.kimi.query(
      { kind: 'api-key', key: 'sk-kimi-fake-12345678901234567890' },
      makeCtx(async (url) => {
        assert.equal(url, 'https://api.moonshot.cn/v1/users/me/balance');
        return {
          status: 200,
          json: {
            code: 0,
            data: { available_balance: 49.59, voucher_balance: 46.59, cash_balance: 3.0 },
            scode: 0,
            status: true,
          },
        };
      }),
    );
    assert.equal(res.currency, 'CNY');
    assert.equal(res.totalBalance, 49.59);
    assert.equal(res.grantedBalance, 46.59);
    assert.equal(res.cashBalance, 3);

    await assert.rejects(
      () =>
        ADAPTERS.kimi.query(
          { kind: 'api-key', key: 'sk-bad', env: { BALANCE_HUB_BASE_URL: 'https://api.moonshot.ai' } },
          makeCtx(async () => ({ status: 200, json: { code: 401, data: null } })),
        ),
      (e) => e.status === 'auth_failed',
    );
  }

  // 3. MiMo
  {
    const res = await ADAPTERS.mimo.query(
      { kind: 'api-key', key: 'sk-mimo-fake-12345678901234567890' },
      makeCtx(async (url) => {
        assert.equal(url, 'https://api.xiaomimimo.com/v1/platform/balance');
        return {
          status: 200,
          json: {
            object: 'balance',
            is_available: true,
            balance_infos: [
              {
                currency: 'CNY',
                cash_balance: '20.5',
                gift_balance: '5.0',
                frozen_balance: '1.0',
                credit_limit: '100',
                credit_available: '80',
                total_available: '105.5',
              },
            ],
          },
        };
      }),
    );
    assert.equal(res.totalBalance, 105.5);
    assert.equal(res.cashBalance, 20.5);
    assert.equal(res.grantedBalance, 5);
    assert.equal(res.frozenBalance, 1);
    assert.equal(res.creditLimit, 80);
  }

  // 4. MiniMax (pay-as-you-go + Token Plan + auth_failed)
  {
    const payg = await ADAPTERS.minimax.query(
      { kind: 'api-key', key: 'sk-api-minimax-fake-1234567890123456' },
      makeCtx(async (url) => {
        assert.equal(url, 'https://api.minimaxi.com/account/query_balance');
        return {
          status: 200,
          json: { available_amount: 64.25, cash_balance: 50, base_resp: { status_code: 0, status_msg: '' } },
        };
      }),
    );
    assert.equal(payg.totalBalance, 64.25);
    assert.equal(payg.cashBalance, 50);

    const plan = await ADAPTERS.minimax.query(
      { kind: 'api-key', key: 'sk-cp-minimax-plan-1234567890123456' },
      makeCtx(async (url) => {
        assert.equal(url, 'https://api.minimaxi.com/v1/token_plan/remains');
        return {
          status: 200,
          json: {
            model_remains: [
              {
                model_name: 'general',
                current_interval_remaining_percent: 78,
                end_time: 1792699200000,
                current_weekly_remaining_percent: 60,
                weekly_end_time: 1795291200000,
              },
            ],
            base_resp: { status_code: 0, status_msg: '' },
          },
        };
      }),
    );
    assert.equal(plan.currency, 'credits');
    assert.equal(plan.windows.length, 2);
    assert.deepEqual(plan.windows[0], { label: '5h', used: 22, total: 100, usedPercent: 22, resetAt: 1792699200000 });
    assert.deepEqual(plan.windows[1], { label: '7d', used: 40, total: 100, usedPercent: 40, resetAt: 1795291200000 });

    await assert.rejects(
      () =>
        ADAPTERS.minimax.query(
          { kind: 'api-key', key: 'sk-api-bad' },
          makeCtx(async () => ({ status: 200, json: { base_resp: { status_code: 1004, status_msg: 'not authorized' } } })),
        ),
      (e) => e.status === 'auth_failed',
    );
  }

  // 5. Zhipu (GET + 405 POST fallback + code 1000 + Coding Plan)
  {
    let calls = 0;
    const zp = await ADAPTERS.zhipu.query(
      { kind: 'api-key', key: 'zhipu-key-12345678901234567890' },
      makeCtx(async (url, opts) => {
        calls += 1;
        if (calls === 1) {
          assert.equal(opts.method, 'GET');
          return { status: 405, json: {} };
        }
        assert.equal(opts.method, 'POST');
        return {
          status: 200,
          json: {
            code: 200,
            success: true,
            data: { balance: 12.5, availableBalance: 12.5, frozenBalance: 0, rechargeAmount: 100 },
          },
        };
      }),
    );
    assert.equal(calls, 2);
    assert.equal(zp.totalBalance, 12.5);
    assert.equal(zp.spendMode, 'balance-delta');

    const zpWithNativeSpend = await ADAPTERS.zhipu.query(
      { kind: 'api-key', key: 'zhipu-key-12345678901234567890' },
      makeCtx(async () => ({
        status: 200,
        json: {
          code: 200,
          success: true,
          data: { balance: 12.5, availableBalance: 12.5, todaySpendAmount: 0 },
        },
      })),
    );
    assert.equal(zpWithNativeSpend.todaySpend, 0);
    assert.equal(zpWithNativeSpend.spendMode, undefined);
    assert.equal(zpWithNativeSpend.detail.todaySpendSource, 'todaySpendAmount (实时)');

    await assert.rejects(
      () =>
        ADAPTERS.zhipu.query(
          { kind: 'api-key', key: 'bad' },
          makeCtx(async () => ({ status: 200, json: { code: 1000, msg: '身份验证失败。', success: false } })),
        ),
      (e) => e.status === 'auth_failed',
    );

    const coding = await ADAPTERS.zhipu.query(
      { kind: 'api-key', key: 'coding-key', env: { BALANCE_HUB_BASE_URL: 'https://open.bigmodel.cn/api/coding' } },
      makeCtx(async (url) => {
        assert.equal(url, 'https://open.bigmodel.cn/api/monitor/usage/quota/limit');
        return {
          status: 200,
          json: { code: 200, data: { limits: [{ type: 'CREDIT_LIMIT', number: 5, unit: 3, currentValue: 20, usage: 100, nextResetTime: 1790000000000 }] } },
        };
      }),
    );
    assert.equal(coding.currency, 'credits');
    assert.equal(coding.windows[0].label, '5h');
    assert.equal(coding.windows[0].used, 20);
    assert.equal(coding.windows[0].total, 100);
  }

  // 5b. Dedicated Coding Plan adapters (zhipu-coding, minimax-coding, kimi-coding)
  {
    const zpCoding = await ADAPTERS['zhipu-coding'].query(
      { kind: 'api-key', key: 'zp-coding-key' },
      makeCtx(async (url) => {
        assert.equal(url, 'https://open.bigmodel.cn/api/monitor/usage/quota/limit');
        return {
          status: 200,
          json: {
            code: 200,
            data: {
              level: 'pro',
              limits: [
                { type: 'TOKENS_LIMIT', unit: 3, percentage: 18, nextResetTime: 1790000000000 },
                { type: 'CREDIT_LIMIT', unit: 6, currentValue: 30, usage: 200, nextResetTime: 1790500000000 },
              ],
            },
          },
        };
      }),
    );
    assert.equal(zpCoding.currency, 'credits');
    assert.equal(zpCoding.detail.plan, 'pro');
    assert.equal(zpCoding.windows[0].label, '5h');
    assert.equal(zpCoding.windows[0].usedPercent, 18);
    assert.equal(zpCoding.windows[1].label, '7d');
    assert.equal(zpCoding.windows[1].usedPercent, 15);

    const mmCoding = await ADAPTERS['minimax-coding'].query(
      { kind: 'api-key', key: 'sk-cp-minimax-coding-123456' },
      makeCtx(async (url) => {
        assert.equal(url, 'https://api.minimaxi.com/v1/token_plan/remains');
        return {
          status: 200,
          json: {
            model_remains: [
              {
                model_name: 'MiniMax-M3',
                current_interval_remaining_percent: 85,
                end_time: 1792699200000,
                current_weekly_remaining_percent: 70,
                weekly_end_time: 1795291200000,
              },
            ],
            base_resp: { status_code: 0, status_msg: '' },
          },
        };
      }),
    );
    assert.equal(mmCoding.currency, 'credits');
    assert.equal(mmCoding.windows[0].usedPercent, 15);
    assert.equal(mmCoding.windows[1].usedPercent, 30);

    const kimiCoding = await ADAPTERS['kimi-coding'].query(
      { kind: 'api-key', key: 'sk-kimi-coding-123456' },
      makeCtx(async (url) => {
        assert.equal(url, 'https://api.kimi.com/coding/v1/usages');
        return {
          status: 200,
          json: {
            user: { membership: { level: 'LEVEL_PRO' } },
            usage: { limit: '100', remaining: '65', resetTime: '2026-12-01T00:00:00Z' },
            limits: [
              {
                window: { timeUnit: 'TIME_UNIT_MINUTE', duration: 300 },
                detail: { limit: '50', used: '10', resetTime: '2026-11-29T00:00:00Z' },
              },
            ],
          },
        };
      }),
    );
    assert.equal(kimiCoding.currency, 'credits');
    assert.equal(kimiCoding.detail.plan, 'LEVEL_PRO');
    assert.equal(kimiCoding.windows[0].label, '5h');
    assert.equal(kimiCoding.windows[0].usedPercent, 20);
    assert.equal(kimiCoding.windows[1].label, '7d');
    assert.equal(kimiCoding.windows[1].usedPercent, 35);
  }

  // 6. Bailian (BSS AK/SK only; legacy Bearer record rejected cleanly)
  {
    await assert.rejects(
      () =>
        ADAPTERS.bailian.query(
          { kind: 'api-key', key: 'sk-bailian-fake-12345678901234567890' },
          makeCtx(async () => {
            throw new Error('should not issue request for unsupported kind');
          }),
        ),
      (e) => e.code === 'UNSUPPORTED_CREDENTIAL_KIND',
    );

    const bss = await ADAPTERS.bailian.query(
      { kind: 'grant', payload: { accessKey: 'LTAI_TEST', secretKey: 'SEC_TEST' } },
      makeCtx(async (url) => {
        assert.ok(url.startsWith('https://business.aliyuncs.com/?'));
        return {
          status: 200,
          json: {
            Code: '200',
            Success: true,
            Data: { AvailableAmount: '10000.00', AvailableCashAmount: '9500.00', CreditAmount: '500.00', Currency: 'CNY', QuotaLimit: '10000.00' },
          },
        };
      }),
    );
    assert.equal(bss.totalBalance, 10000);
    assert.equal(bss.cashBalance, 9500);
    assert.equal(bss.creditLimit, 500);

    // Regression: QueryAccountBill answers Code:"Success" (not "200"); the
    // spend lookup must accept it and sum PretaxAmount instead of failing.
    const billBss = await ADAPTERS.bailian.query(
      { kind: 'grant', payload: { accessKey: 'LTAI_TEST', secretKey: 'SEC_TEST' } },
      makeCtx(async (url) => {
        assert.ok(url.startsWith('https://business.aliyuncs.com/?'));
        if (url.includes('Action=QueryAccountBill')) {
          return {
            status: 200,
            json: {
              Code: 'Success',
              Message: 'Successful!',
              Success: true,
              Data: {
                TotalCount: 2,
                Items: { Item: [{ PretaxAmount: 1.2345 }, { PretaxAmount: 2 }] },
              },
            },
          };
        }
        return {
          status: 200,
          json: {
            Code: '200',
            Success: true,
            Data: { AvailableAmount: '10000.00', AvailableCashAmount: '9500.00', CreditAmount: '500.00', Currency: 'CNY' },
          },
        };
      }),
    );
    assert.equal(billBss.totalBalance, 10000);
    assert.equal(billBss.todaySpend, 3.23);
    assert.equal(billBss.detail.todayBillCount, 2);
    assert.ok(billBss.detail.todaySpendSource.startsWith('QueryAccountBill'));
    assert.equal(billBss.detail.todaySpendError, undefined);

    // A genuine bill failure still degrades without breaking the balance row.
    const billFail = await ADAPTERS.bailian.query(
      { kind: 'grant', payload: { accessKey: 'LTAI_TEST', secretKey: 'SEC_TEST' } },
      makeCtx(async (url) => {
        if (url.includes('Action=QueryAccountBill')) {
          return { status: 200, json: { Code: 'NoPermission', Message: 'denied', Success: false } };
        }
        return {
          status: 200,
          json: { Code: '200', Success: true, Data: { AvailableAmount: '10000.00', Currency: 'CNY' } },
        };
      }),
    );
    assert.equal(billFail.totalBalance, 10000);
    assert.equal(billFail.todaySpend, undefined);
    assert.equal(billFail.detail.todaySpendError, 'denied');
  }

  // 7. Hunyuan (fen -> yuan)
  {
    const hy = await ADAPTERS.hunyuan.query(
      { kind: 'grant', payload: { accessKey: 'AKID_TEST', secretKey: 'SECRET_TEST' } },
      makeCtx(async (url, opts) => {
        assert.equal(url, 'https://billing.tencentcloudapi.com/');
        assert.equal(opts.method, 'POST');
        return {
          status: 200,
          json: {
            Response: {
              Balance: 10000,
              RealBalance: 10000,
              CashAccountBalance: 9000,
              PresentAccountBalance: 1000,
              FreezeAmount: 0,
              OweAmount: 0,
              CreditAmount: 0,
              TempCredit: 0,
              Uin: 123456,
            },
          },
        };
      }),
    );
    assert.equal(hy.totalBalance, 100);
    assert.equal(hy.cashBalance, 90);
    assert.equal(hy.grantedBalance, 10);

    await assert.rejects(
      () =>
        ADAPTERS.hunyuan.query(
          { kind: 'grant', payload: { accessKey: 'AKID_TEST', secretKey: 'BAD' } },
          makeCtx(async () => ({ status: 200, json: { Response: { Error: { Code: 'UnauthorizedOperation.CamNoAuth', Message: 'No auth' } } } })),
        ),
      (e) => e.status === 'forbidden',
    );
  }

  // 8. Volcengine
  {
    const vc = await ADAPTERS.volcengine.query(
      { kind: 'grant', payload: { accessKey: 'AKLT_TEST', secretKey: 'SECRET_TEST', region: 'cn-beijing' } },
      makeCtx(async (url, opts) => {
        assert.equal(url, 'https://billing.volcengineapi.com/?Action=QueryBalanceAcct&Version=2022-01-01');
        assert.equal(opts.method, 'POST');
        return {
          status: 200,
          json: {
            Result: {
              AccountID: '2100000001',
              AvailableBalance: '77.01',
              CashBalance: '70.00',
              CreditLimit: '0.00',
              FreezeAmount: '0.00',
              ArrearsBalance: '0.00',
            },
          },
        };
      }),
    );
    assert.equal(vc.totalBalance, 77.01);
    assert.equal(vc.cashBalance, 70);
    assert.equal(vc.detail.accountId, '2100000001');

    // 8b. Volcengine Coding Plan (GetCodingPlanUsage)
    const vcCoding = await ADAPTERS['volcengine-coding'].query(
      { kind: 'grant', payload: { accessKey: 'AKLT_TEST', secretKey: 'SECRET_TEST', region: 'cn-beijing' } },
      makeCtx(async (url, opts) => {
        assert.equal(url, 'https://open.volcengineapi.com/?Action=GetCodingPlanUsage&Version=2024-01-01');
        assert.equal(opts.method, 'POST');
        assert.match(opts.headers.Authorization, /\/cn-beijing\/ark\/request,/);
        return {
          status: 200,
          json: {
            Result: {
              Status: 'Running',
              UpdateTimestamp: 1787809945,
              QuotaUsage: [
                { Level: 'monthly', Percent: 62.2, ResetTimestamp: 1789747199 },
                { Level: 'session', Percent: 0.86, ResetTimestamp: 1787827338 },
                { Level: 'weekly', Percent: 24.4, ResetTimestamp: 18105600 },
              ],
            },
          },
        };
      }),
    );
    assert.equal(vcCoding.currency, 'credits');
    assert.equal(vcCoding.windows.length, 3);
    assert.deepEqual(vcCoding.windows[0], { label: '5h', used: 0.86, total: 100, usedPercent: 0.86, resetAt: 1787827338000 });
    assert.deepEqual(vcCoding.windows[1], { label: '7d', used: 24.4, total: 100, usedPercent: 24.4 });
    assert.deepEqual(vcCoding.windows[2], { label: '30d', used: 62.2, total: 100, usedPercent: 62.2, resetAt: 1789747199000 });

    const vcUnsub = await ADAPTERS['volcengine-coding'].query(
      { kind: 'grant', payload: { accessKey: 'AKLT_TEST', secretKey: 'SECRET_TEST' } },
      makeCtx(async () => ({ status: 200, json: { Result: { QuotaUsage: [] } } })),
    );
    assert.equal(vcUnsub.windows.length, 0);
    assert.equal(vcUnsub.detail.subscribed, 'false');
  }

  // Google Antigravity official `agy -p /usage --output-format json` parsing + CLI invocation
  {
    const sampleAgyJson = {
      conversation_id: '',
      status: 'SUCCESS',
      response:
        'Gemini Models\tWeekly Limit Remaining\t45%\t2026-12-05T10:41:42Z\n' +
        'Gemini Models\tFive Hour Limit Remaining\t14%\t2026-11-29T12:09:42Z\n' +
        'Claude and GPT models\tWeekly Limit Remaining\t99%\t2026-12-05T15:32:51Z\n' +
        'Claude and GPT models\tFive Hour Limit Remaining\t100%\t1970-01-01T00:00:00Z\n',
      command: {
        name: 'usage',
        data: {
          groups: [
            {
              name: 'Gemini Models',
              description: 'Gemini 4 Neon, Gemini 4 Argon, Gemini 3.8 Flash',
              buckets: [
                {
                  id: 'gemini-weekly',
                  name: 'Weekly Limit Remaining',
                  window: 'weekly',
                  remaining_fraction: 0.45,
                  reset_time: '2026-12-05T10:41:42Z',
                },
                {
                  id: 'gemini-5h',
                  name: 'Five Hour Limit Remaining',
                  window: '5h',
                  remaining_fraction: 0.14,
                  reset_time: '2026-11-29T12:09:42Z',
                },
              ],
            },
            {
              name: 'Claude and GPT models',
              description: 'Claude Opus 5.5, Claude Sonnet 5.5, GPT-OSS 120B',
              buckets: [
                {
                  id: '3p-weekly',
                  name: 'Weekly Limit Remaining',
                  window: 'weekly',
                  remaining_fraction: 0.99,
                  reset_time: '2026-12-05T15:32:51Z',
                },
                {
                  id: '3p-5h',
                  name: 'Five Hour Limit Remaining',
                  window: '5h',
                  remaining_fraction: 1,
                  reset_time: '1970-01-01T00:00:00Z',
                },
              ],
            },
          ],
        },
      },
    };

    const parsed = parseAgyUsageOutput(sampleAgyJson);
    assert.equal(parsed.currency, 'credits');
    assert.equal(parsed.detail.source, 'agy CLI (/usage)');
    assert.equal(parsed.windows.length, 4);
    assert.equal(parsed.windows[0].label, 'Gemini 5h');
    assert.equal(parsed.windows[0].usedPercent, 86);
    assert.equal(parsed.windows[1].label, 'Gemini 7d');
    assert.equal(parsed.windows[1].usedPercent, 55);
    assert.equal(parsed.windows[2].label, 'Claude 5h');
    assert.equal(parsed.windows[2].usedPercent, 0);
    assert.equal(parsed.windows[2].resetAt, undefined);
    assert.equal(parsed.windows[3].label, 'Claude 7d');
    assert.equal(parsed.windows[3].usedPercent, 1);

    // Tab-text fallback if command.data.groups is absent
    const fallbackParsed = parseAgyUsageOutput({
      status: 'SUCCESS',
      response: 'Gemini Models\tFive Hour Limit Remaining\t60%\t2026-11-29T12:09:42Z\n',
    });
    assert.equal(fallbackParsed.windows.length, 1);
    assert.equal(fallbackParsed.windows[0].label, 'Gemini 5h');
    assert.equal(fallbackParsed.windows[0].usedPercent, 40);

    // Auth failure mapping
    await assert.rejects(
      () =>
        ADAPTERS.antigravity.query(
          { kind: 'grant', payload: { agyPath: 'C:\\fake\\agy.exe' } },
          {
            ...makeCtx(async () => ({ status: 200, json: {} })),
            execCli: async () => {
              const e = new Error('not logged in');
              e.stderr = 'Please sign in first (401)';
              throw e;
            },
          },
        ),
      (e) => e.status === 'auth_failed' && e.code === 'AGY_AUTH_REQUIRED',
    );

    // Success CLI execution + proxy env forwarding
    const cliRes = await ADAPTERS.antigravity.query(
      { kind: 'grant', payload: { agyPath: 'C:\\fake\\agy.exe', proxyUrl: 'http://127.0.0.1:7897' } },
      {
        ...makeCtx(async () => ({ status: 200, json: {} })),
        execCli: async (binPath, args, opts) => {
          assert.match(binPath, /agy\.exe$/);
          assert.deepEqual(args, ['-p', '/usage', '--output-format', 'json', '--print-timeout', '25s']);
          assert.equal(opts.env.HTTPS_PROXY, 'http://127.0.0.1:7897');
          return { stdout: `log line before json\n${JSON.stringify(sampleAgyJson)}\n`, stderr: '' };
        },
      },
    );
    assert.equal(cliRes.windows.length, 4);
    assert.equal(cliRes.windows[0].usedPercent, 86);
  }
}

async function runSchedulerAndRouteTests() {
  assert.equal(clampIntervalMinutes(0), 1);
  assert.equal(clampIntervalMinutes(9999), 1440);
  assert.equal(clampIntervalMinutes(12.6), 13);
  assert.equal(clampIntervalMinutes('bad', 45), 45);

  const tempDir = mkdtempSync(join(tmpdir(), 'bh-sched-test-'));
  try {
    const scheduleFilePath = join(tempDir, 'schedule.json');
    const preferencesFilePath = join(tempDir, 'preferences.json');
    const fakeAgyBin = join(tempDir, 'agy.exe');
    writeFileSync(fakeAgyBin, '', 'utf8');

    const store = new Map();
    store.set('balance-hub/deepseek', { kind: 'api-key', key: 'sk-deepseek-test-key' });
    const routes = new Map();
    const disposers = [];
    const ctx = {
      credentials: {
        describeRecord: async (k) => {
          const rec = store.get(k);
          return rec ? { configured: true, kind: rec.kind, writable: true } : { configured: false, writable: true };
        },
        readRecord: async (k) => store.get(k) ?? null,
        modifyRecord: async (k, fn) => {
          const next = await fn(store.get(k) ?? null);
          store.set(k, next);
        },
        deleteRecord: async (k) => store.delete(k),
      },
      connection: { requestRejection: () => undefined },
      webServer: {
        port: 0,
        register: (route) => {
          routes.set(route.path, route);
          return () => routes.delete(route.path);
        },
      },
      effect: (fn) => {
        const d = fn();
        if (typeof d === 'function') disposers.push(d);
      },
    };

    const config = {
      cacheTtlMs: 60_000,
      requestTimeoutMs: 5_000,
      maxResponseBytes: 262_144,
      warnBalanceThreshold: 50,
      lowBalanceThreshold: 10,
      disabledProviders: {},
      antigravityCliBin: fakeAgyBin,
      opendesignCliBin: '',
      scheduleFilePath,
      preferencesFilePath,
      spendSnapshotFilePath: join(tempDir, 'spend-snapshots.json'),
    };

    let agyQueryCalls = 0;
    let deepseekQueryCalls = 0;
    const mockAdapters = {
      ...ADAPTERS,
      deepseek: {
        ...ADAPTERS.deepseek,
        query: async () => {
          deepseekQueryCalls += 1;
          return {
            status: 'ok',
            currency: 'CNY',
            totalBalance: 88.5,
            cashBalance: 88.5,
          };
        },
      },
      antigravity: {
        ...ADAPTERS.antigravity,
        query: (rec, qctx) => {
          agyQueryCalls += 1;
          return ADAPTERS.antigravity.query(rec, {
            ...qctx,
            execCli: async () => ({
              stdout: JSON.stringify({
                status: 'SUCCESS',
                command: {
                  name: 'usage',
                  data: {
                    groups: [
                      {
                        name: 'Gemini Models',
                        buckets: [{ id: 'gemini-5h', window: '5h', remaining_fraction: 0.8 }],
                      },
                    ],
                  },
                },
              }),
              stderr: '',
            }),
          });
        },
      },
    };

    const preferences = createPreferences({ config, adapters: mockAdapters });
    const registry = createRegistry({ ctx, config, adapters: mockAdapters, preferences });
    const scheduler = createScheduler({ registry, config });
    registry.setScheduleProvider(() => scheduler.getScheduleState());
    registerRoutes(ctx, registry, mockAdapters, scheduler, preferences);
    scheduler.start();

    assert.equal(scheduler.getScheduleState().enabled, false);
    assert.equal(scheduler.getScheduleState().intervalMinutes, 30);

    // Invalid interval rejection via route
    const invokeRoute = async (path, method, bodyObj) => {
      const route = routes.get(path);
      assert.ok(route, `Missing route ${path}`);
      const chunks = bodyObj !== undefined ? [Buffer.from(JSON.stringify(bodyObj), 'utf8')] : [];
      const req = {
        method,
        url: path,
        headers: bodyObj !== undefined ? { 'content-type': 'application/json' } : {},
        async *[Symbol.asyncIterator]() {
          for (const c of chunks) yield c;
        },
      };
      let statusCode = 0;
      let rawBody = '';
      const res = {
        writeHead(code) { statusCode = code; },
        end(text) { rawBody = text; },
      };
      await route.handler(req, res);
      return { statusCode, json: JSON.parse(rawBody) };
    };

    const badResp = await invokeRoute('/api/balance-hub/schedule', 'PUT', { intervalMinutes: 0 });
    assert.equal(badResp.statusCode, 400);
    assert.equal(badResp.json.error.code, 'INVALID_INTERVAL');

    const okResp = await invokeRoute('/api/balance-hub/schedule', 'PUT', {
      enabled: true,
      intervalMinutes: 15,
      runNow: true,
    });
    assert.equal(okResp.statusCode, 200);
    assert.equal(okResp.json.ok, true);
    assert.equal(okResp.json.schedule.enabled, true);
    assert.equal(okResp.json.schedule.intervalMinutes, 15);
    assert.ok(okResp.json.schedule.lastRunAt > 0);
    assert.ok(okResp.json.schedule.nextRunAt > Date.now());
    const agyRow = okResp.json.state.providers.find((p) => p.provider === 'antigravity');
    assert.equal(agyRow.status, 'ok');
    assert.equal(agyRow.enabled, true);
    assert.equal(agyRow.windows[0].usedPercent, 20);
    assert.equal(agyQueryCalls, 1);
    assert.equal(deepseekQueryCalls, 1);

    // Per-account query toggle validation & enforcement
    const badPrefUnknown = await invokeRoute('/api/balance-hub/preferences', 'PUT', {
      provider: 'unknown-provider',
      enabled: false,
    });
    assert.equal(badPrefUnknown.statusCode, 400);
    assert.equal(badPrefUnknown.json.error.code, 'UNKNOWN_PROVIDER');

    const badPrefType = await invokeRoute('/api/balance-hub/preferences', 'PUT', {
      provider: 'deepseek',
      enabled: 'no',
    });
    assert.equal(badPrefType.statusCode, 400);
    assert.equal(badPrefType.json.error.code, 'INVALID_PREFERENCE');

    // Disable antigravity only: deepseek still runs, antigravity is skipped and excluded from errors
    const disableAgy = await invokeRoute('/api/balance-hub/preferences', 'PUT', {
      provider: 'antigravity',
      enabled: false,
    });
    assert.equal(disableAgy.statusCode, 200);
    assert.equal(disableAgy.json.ok, true);
    assert.equal(disableAgy.json.preferences.disabledProviders.antigravity, true);
    assert.equal(disableAgy.json.preferences.enabledProviders.antigravity, false);
    const agyDisabledRow = disableAgy.json.state.providers.find((p) => p.provider === 'antigravity');
    assert.equal(agyDisabledRow.enabled, false);
    assert.equal(agyDisabledRow.status, 'unsupported');
    assert.equal(agyDisabledRow.error.code, 'DISABLED');
    const agyCfg = disableAgy.json.state.configured.find((c) => c.id === 'antigravity');
    assert.equal(agyCfg.configured, true);
    assert.equal(agyCfg.enabled, false);

    // Single refresh and scheduled run must NOT invoke antigravity adapter while disabled
    const refreshDisabled = await invokeRoute('/api/balance-hub/refresh', 'POST', { provider: 'antigravity' });
    assert.equal(refreshDisabled.statusCode, 200);
    assert.equal(agyQueryCalls, 1);

    await scheduler.triggerRun();
    assert.equal(agyQueryCalls, 1);
    assert.equal(deepseekQueryCalls, 2);

    // Disable deepseek too: CNY summary drops to 0 and scheduler skips all queries
    const disableDeepseek = await invokeRoute('/api/balance-hub/preferences', 'PUT', {
      provider: 'deepseek',
      enabled: false,
    });
    assert.equal(disableDeepseek.statusCode, 200);
    assert.equal(disableDeepseek.json.state.summary.totalBalanceCny, 0);
    assert.equal(disableDeepseek.json.state.summary.disabledCount, 2);
    assert.equal(disableDeepseek.json.state.summary.errorCount, 0);

    await scheduler.triggerRun();
    assert.equal(agyQueryCalls, 1);
    assert.equal(deepseekQueryCalls, 2);

    // Persistence across preferences re-creation
    const preferences2 = createPreferences({ config, adapters: mockAdapters });
    assert.equal(preferences2.isDisabled('antigravity'), true);
    assert.equal(preferences2.isDisabled('deepseek'), true);
    assert.equal(preferences2.isEnabled('kimi'), true);

    // Re-enabling deepseek restores querying
    const enableDeepseek = await invokeRoute('/api/balance-hub/preferences', 'PUT', {
      provider: 'deepseek',
      enabled: true,
    });
    assert.equal(enableDeepseek.statusCode, 200);
    const refreshDeepseek = await invokeRoute('/api/balance-hub/refresh', 'POST', { provider: 'deepseek' });
    assert.equal(refreshDeepseek.statusCode, 200);
    assert.equal(deepseekQueryCalls, 3);
    assert.equal(refreshDeepseek.json.summary.totalBalanceCny, 88.5);

    // Persistence across scheduler re-creation
    scheduler.dispose();
    const scheduler2 = createScheduler({ registry, config });
    assert.equal(scheduler2.getScheduleState().enabled, true);
    assert.equal(scheduler2.getScheduleState().intervalMinutes, 15);
    scheduler2.dispose();
    disposers.forEach((d) => d());
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

async function runSecurityTests() {
  // Base URL allowlist enforcement
  assert.throws(
    () => resolveBaseUrl('https://evil.example.com', 'https://api.deepseek.com', ['api.deepseek.com']),
    (e) => e.code === 'UNTRUSTED_HOST',
  );
  assert.throws(
    () => resolveBaseUrl('http://api.deepseek.com', 'https://api.deepseek.com', ['api.deepseek.com']),
    (e) => e.code === 'INSECURE_BASE_URL',
  );
  assert.throws(
    () => resolveBaseUrl('https://user:pass@api.deepseek.com', 'https://api.deepseek.com', ['api.deepseek.com']),
    (e) => e.code === 'INVALID_BASE_URL',
  );

  // TLS trust failures get an actionable code and hint instead of a bare network error
  {
    const originalFetch = globalThis.fetch;
    const tlsError = Object.assign(new TypeError('fetch failed'), {
      cause: { code: 'SELF_SIGNED_CERT_IN_CHAIN' },
    });
    globalThis.fetch = async () => {
      throw tlsError;
    };
    try {
      await assert.rejects(
        () => fetchJson('https://api.moonshot.cn/v1/users/me/balance'),
        (e) => {
          assert.equal(e.status, 'network_error');
          assert.equal(e.code, 'TLS_CERT_UNTRUSTED');
          assert.equal(e.retryable, false);
          assert.ok(e.message.includes('api.moonshot.cn'));
          assert.ok(e.message.includes('NODE_EXTRA_CA_CERTS'));
          return true;
        },
      );

      // A plain connection failure keeps the generic network error
      globalThis.fetch = async () => {
        throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
      };
      await assert.rejects(
        () => fetchJson('https://api.moonshot.cn/v1/users/me/balance'),
        (e) => e.status === 'network_error' && e.code === 'NETWORK_ERROR' && e.retryable === true,
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  }

  // Secret redaction
  const fakeSecrets = [    'sk-TEST-SECRET-KEY-123456789012',
    'AKIDTESTSECRETID1234567890',
    'AKLTTESTACCESSKEY1234567890',
    'LTAITESTACCESSKEY1234567890',
  ];
  for (const secret of fakeSecrets) {
    const out = redact(`Auth failed with Bearer ${secret} and raw ${secret}`);
    assert.ok(!out.includes(secret), `Secret leaked in redact(): ${secret}`);
  }

  // Summary calculation ignores USD, credits, and disabled providers
  const summary = summarize([
    { status: 'ok', currency: 'CNY', totalBalance: 100.12 },
    { status: 'ok', currency: 'USD', totalBalance: 50 },
    { status: 'ok', currency: 'credits' },
    { status: 'ok', currency: 'CNY', totalBalance: 25.38 },
    { status: 'unconfigured' },
    { status: 'unsupported', enabled: false },
    { status: 'auth_failed' },
  ]);
  assert.equal(summary.totalBalanceCny, 125.5);
  assert.equal(summary.okCnyCount, 2);
  assert.equal(summary.okCount, 4);
  assert.equal(summary.unconfiguredCount, 1);
  assert.equal(summary.disabledCount, 1);
  assert.equal(summary.errorCount, 1);

  // Manifest & locale integrity checks
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'dsh-balance-hub');
  assert.equal(pkg.exports['.'], './index.js');
  assert.equal(pkg.exports['./client'], './client.js');
  assert.equal(pkg.exports['./icon'], './icon.svg');
  const zh = JSON.parse(readFileSync(join(ROOT, 'locale/zh.json'), 'utf8'));
  const en = JSON.parse(readFileSync(join(ROOT, 'locale/en.json'), 'utf8'));
  assert.ok(zh.meta?.title && zh.meta?.description);
  assert.ok(en.meta?.title && en.meta?.description);
  const clientCode = readFileSync(join(ROOT, 'client.js'), 'utf8');
  assert.ok(!clientCode.includes('@deepseek-ai/dsh-client-ui-'), 'Client must not import host UI packages');
  assert.ok(clientCode.includes(`id: '${pkg.name}'`), 'Client module loader id must match package.json name');
  assert.equal(Object.keys(ADAPTERS).length, 17);
  assert.equal(PROVIDER_ORDER.length, 17);
}

await runSignTests();
await runAdapterTests();
await runSchedulerAndRouteTests();
await runSecurityTests();
console.log('ALL_UNIT_AND_SECURITY_TESTS_PASSED');
