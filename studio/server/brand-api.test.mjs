import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { brandImports } from './brand-import.mjs';
import { StudioError } from './catalog.mjs';

const input = 'https://www.xiaohongshu.com/user/profile/690000000000000000000001';

function workbench(t) {
  const routes = new Map();
  const api = {
    post: (path, handler) => routes.set(path, handler),
    get() {},
  };
  const posts = [{ title: '周末双打', images: [{ thumb: '/thumb/1' }] }];
  const collectBrand = t.mock.fn(async () => ({ posts, url: input, name: '网球社' }));
  const analyzeBrand = t.mock.fn(async () => ({ industry: '网球' }));
  const analyzeWithApi = t.mock.fn(async () => ({ industry: '运动' }));
  const apiReady = t.mock.fn(() => true);
  brandImports(api, {
    brands: { prepare: async (data, analysis) => ({ ...data, ...analysis }) },
    isBusy: () => false, sync: {current: () => null},
    collectBrand, analyzeBrand, analyzeWithApi, apiReady,
  });
  function start(options) {
    let job;
    const response = {
      status(code) { assert.equal(code, 202); return this; },
      json(result) { job = result.job; },
    };
    routes.get('/brand-import')({ is: () => true, body: {input, ...options} }, response);
    return job;
  }
  return { start, collectBrand, analyzeWithApi, analyzeBrand, apiReady, posts };
}

test('品牌分析仅在明确选择 API 时调用一次，不影响下一次默认导入', async t => {
  const c = workbench(t);
  const job = c.start({provider: 'openai', login: true});
  assert.throws(() => c.start({provider: 'openai'}), {status: 409});
  await delay(0);
  assert.equal(job.status, 'done');
  assert.equal(job.result.industry, '运动');
  assert.equal(c.collectBrand.mock.calls[0].arguments[0].login, true);
  assert.equal(c.analyzeWithApi.mock.calls[0].arguments[0].posts, c.posts);
  assert.equal(c.analyzeBrand.mock.callCount(), 0);
  const regular = c.start({});
  await delay(0);
  assert.equal(regular.result.industry, '网球');
  assert.equal(c.analyzeBrand.mock.callCount(), 1);
  assert.equal(c.analyzeWithApi.mock.callCount(), 1);
  assert.equal(c.apiReady.mock.callCount(), 1);
});

test('分析方式无效、额外密钥或缺少本机配置时不启动采集', t => {
  const c = workbench(t);
  for (const provider of [null, '', 'unknown', ['openai']]) {
    assert.throws(() => c.start({provider}), {status: 400});
  }
  assert.throws(() => c.start({provider: 'openai', apiKey: 'ignored'}), {status: 400});
  c.apiReady.mock.mockImplementationOnce(() => false);
  assert.throws(() => c.start({provider: 'openai'}), {status: 503});
  assert.equal(c.collectBrand.mock.callCount(), 0);
  assert.equal(c.analyzeWithApi.mock.callCount(), 0);
});

test('登录重试保留 API 选择，分析失败不重试且不转到 Codex', async t => {
  const c = workbench(t);
  c.collectBrand.mock.mockImplementationOnce(async () => {
    throw Object.assign(new StudioError('需要登录'), {needsLogin: true});
  });
  const first = c.start({provider: 'openai'});
  await delay(0);
  assert.equal(first.needsLogin, true);
  assert.equal(first.provider, 'openai');
  assert.equal(c.analyzeWithApi.mock.callCount(), 0);
  c.analyzeWithApi.mock.mockImplementationOnce(async () => { throw new Error('private diagnostic'); });
  const retry = c.start({provider: first.provider, login: true});
  await delay(0);
  assert.equal(retry.status, 'failed');
  assert.doesNotMatch(retry.error, /private diagnostic/);
  assert.equal(c.analyzeWithApi.mock.callCount(), 1);
  assert.equal(c.analyzeBrand.mock.callCount(), 0);
});
