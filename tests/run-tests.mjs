import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ADAPTERS } from '../host/adapters/index.js';
import { PROVIDER_ORDER } from '../host/providers.js';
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
}

function runSecurityTests() {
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

  // Secret redaction
  const fakeSecrets = [
    'sk-TEST-SECRET-KEY-123456789012',
    'AKIDTESTSECRETID1234567890',
    'AKLTTESTACCESSKEY1234567890',
    'LTAITESTACCESSKEY1234567890',
  ];
  for (const secret of fakeSecrets) {
    const out = redact(`Auth failed with Bearer ${secret} and raw ${secret}`);
    assert.ok(!out.includes(secret), `Secret leaked in redact(): ${secret}`);
  }

  // Summary calculation ignores USD and credits
  const summary = summarize([
    { status: 'ok', currency: 'CNY', totalBalance: 100.12 },
    { status: 'ok', currency: 'USD', totalBalance: 50 },
    { status: 'ok', currency: 'credits' },
    { status: 'ok', currency: 'CNY', totalBalance: 25.38 },
    { status: 'unconfigured' },
    { status: 'auth_failed' },
  ]);
  assert.equal(summary.totalBalanceCny, 125.5);
  assert.equal(summary.okCnyCount, 2);
  assert.equal(summary.okCount, 4);
  assert.equal(summary.unconfiguredCount, 1);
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
  assert.equal(Object.keys(ADAPTERS).length, 12);
  assert.equal(PROVIDER_ORDER.length, 12);
}

await runSignTests();
await runAdapterTests();
runSecurityTests();
console.log('ALL_UNIT_AND_SECURITY_TESTS_PASSED');
