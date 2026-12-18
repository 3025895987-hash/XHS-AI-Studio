import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { studioRoot, StudioError } from './catalog.mjs';
import { createImageApi } from './image-api.mjs';

const keys = { MINIMAX_API_KEY: 'mini-test', ARK_API_KEY: 'ark-test', OPENAI_API_KEY: 'open-test' };
const prompt = '清晨窗边的绿植';
const png = await sharp({ create: { width: 150, height: 200, channels: 3, background: '#cceedd' } }).png().toBuffer();
const success = () => Response.json({ data: [{ b64_json: png.toString('base64') }] });

async function isolated(t, env = { ...keys }) {
  const tmp = join(studioRoot, 'tmp');
  await mkdir(tmp, { recursive: true });
  const directory = await mkdtemp(join(tmp, 'image-api-'));
  const fetch = t.mock.fn(success);
  return { directory, fetch, api: createImageApi({ directory, env, fetch }) };
}

test('只读取指定密钥，按环境变量、专用文件、共享文件排序且可重新检测', async t => {
  const env = {};
  const { directory, api, fetch } = await isolated(t, env);
  assert.deepEqual(api.status(), { minimax: false, seedream: false, openai: false });
  for (const provider of ['minimax', 'openai', 'seedream']) {
    await assert.rejects(api.generate({ provider, prompt }), { status: 503 });
  }
  await writeFile(join(directory, '.env.minimax'), 'MINIMAX_API_KEY=mini-file\nOPENAI_API_KEY=ignored');
  await writeFile(join(directory, '.env.seedream'), 'ARK_API_KEY=ark-file\nOPENAI_IMAGE_MODEL=ignored');
  assert.deepEqual(api.status(), { minimax: true, seedream: true, openai: false });
  assert.equal(fetch.mock.callCount(), 0);
  await writeFile(join(directory, '.env'), 'MINIMAX_API_KEY=mini-shared\nARK_API_KEY=ark-shared\n' +
    'OPENAI_API_KEY="open-shared"\nOPENAI_IMAGE_MODEL=image-model-test\nOPENAI_BASE_URL=https://invalid.example');
  assert.deepEqual(api.status(), { minimax: true, seedream: true, openai: true });
  for (const provider of ['minimax', 'seedream', 'openai']) await api.generate({ provider, prompt });
  Object.assign(env, keys);
  for (const provider of ['minimax', 'seedream', 'openai']) await api.generate({ provider, prompt });
  assert.deepEqual(fetch.mock.calls.map(call => call.arguments[1].headers.Authorization), [
    'Bearer mini-file', 'Bearer ark-file', 'Bearer open-shared', 'Bearer mini-test', 'Bearer ark-test', 'Bearer open-test',
  ]);
  assert.equal(fetch.mock.calls[2].arguments[0], 'https://api.openai.com/v1/images/generations');
  assert.equal(JSON.parse(fetch.mock.calls[2].arguments[1].body).model, 'image-model-test');
  assert.deepEqual(env, keys);
});

test('拦截混用的密钥、未知模型、无效描述及参考图，均不发出请求', async t => {
  const env = { ...keys };
  const { directory, api, fetch } = await isolated(t, env);
  for (const ark of ['ark-test', '11111111-2222-3333-4444-555555555555']) {
    env.MINIMAX_API_KEY = env.OPENAI_API_KEY = env.ARK_API_KEY = ark;
    assert.deepEqual(api.status(), { minimax: false, seedream: true, openai: false });
  }
  env.MINIMAX_API_KEY = 'sk-proj-test';
  env.ARK_API_KEY = env.OPENAI_API_KEY = 'sk-api-test';
  assert.deepEqual(api.status(), { minimax: false, seedream: false, openai: false });
  env.MINIMAX_API_KEY = env.OPENAI_API_KEY = keys.OPENAI_API_KEY;
  await assert.rejects(api.generate({ provider: 'minimax', prompt }), { status: 503 });
  Object.assign(env, keys);
  for (const provider of [undefined, 'https://invalid.example', '__proto__', 'constructor', null, ['minimax']]) {
    await assert.rejects(api.generate({ provider, prompt }), { status: 400 });
  }
  for (const patch of [
    { prompt: ' ' }, { prompt: '窗'.repeat(2001) }, { references: [null] }, { references: null },
    { references: [{ path: 'https://invalid.example' }] }, { references: [{ path: '../relative.png' }] },
    { references: [{ instruction: '窗'.repeat(201) }] }, { references: Array(10).fill({}) },
    { provider: 'seedream', references: [{}, {}] }, { provider: 'openai', references: [{}, {}] },
  ]) await assert.rejects(api.generate({ provider: 'minimax', prompt, ...patch }), { status: 400 });
  const path = join(directory, 'tiny.png');
  await sharp(png).resize(14, 14).toFile(path);
  for (const provider of ['minimax', 'seedream']) {
    await assert.rejects(api.generate({ provider, prompt, references: [{ path }] }), { status: 422 });
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('三个文生图接口各自使用固定地址、模型参数和独立密钥，草稿与品牌档案留在本机', async t => {
  const { api, fetch } = await isolated(t);
  for (const [provider, base, key, options] of [
    ['openai', 'api.openai.com/v1', keys.OPENAI_API_KEY,
      { model: 'gpt-image-2', size: '1152x1536', quality: 'medium', n: 1 }],
    ['minimax', 'api.minimax.cn/v1', keys.MINIMAX_API_KEY,
      { model: 'MiniMax-H3-Image', n: 1, response_format: 'b64_json', area: '2K', aspect_ratio: '3:4' }],
    ['seedream', 'ark.cn-beijing.volces.com/api/v3', keys.ARK_API_KEY,
      { model: 'doubao-seedream-5-5-261028', size: '1344x1792', response_format: 'b64_json', background: 'opaque', watermark: false }],
  ]) {
    const image = await api.generate({ provider, prompt, brand: { name: 'private-brand' }, draft: 'private-note', guide: 'private-guide' });
    assert.deepEqual(image, png);
    const [url, init] = fetch.mock.calls.at(-1).arguments;
    assert.equal(url, 'https://' + base + '/images/generations');
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, 'Bearer ' + key);
    assert.equal(init.headers['Content-Type'], 'application/json');
    assert.ok(init.signal instanceof AbortSignal);
    const { prompt: brief, ...params } = JSON.parse(init.body);
    assert.deepEqual(params, { ...options, output_format: 'png' });
    assert.ok(brief.includes(prompt) && brief.includes('无字'));
    assert.doesNotMatch(init.body, /private|网球|Bearer/);
  }
  assert.equal(fetch.mock.callCount(), 3);
});

test('MiniMax 按序上传九张图，OpenAI 和 Seedream 使用单图，移除原始文件名及 EXIF', async t => {
  const { directory, api, fetch } = await isolated(t, { ...keys, OPENAI_IMAGE_MODEL: 'image-test' });
  const references = [];
  for (let i = 1; i <= 9; i++) {
    const path = join(directory, 'private-' + i + '.jpg');
    await sharp(png).resize(128 + i, 160).withMetadata({ exif: { IFD0: { Copyright: 'private' } } }).jpeg().toFile(path);
    references.push({ path, instruction: '用途' + i, look: 'private-scene' });
  }
  await api.generate({ provider: 'minimax', prompt, references });
  const [url, { body, headers }] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'https://api.minimax.cn/v1/images/edits');
  assert.equal(headers['Content-Type'], undefined);
  assert.ok(body instanceof FormData);
  assert.doesNotMatch(body.get('prompt'), /private/);
  const images = body.getAll('image[]');
  assert.equal(images.length, 9);
  for (const [i, image] of images.entries()) {
    assert.equal(image.name, 'reference-' + (i + 1) + '.png');
    assert.ok(body.get('prompt').includes('图' + (i + 1) + '：用途' + (i + 1)));
    const meta = await sharp(await image.arrayBuffer()).metadata();
    assert.equal(meta.width, 129 + i);
    assert.equal(meta.format, 'png');
    assert.equal(meta.exif, undefined);
  }
  for (const provider of ['openai', 'seedream']) await api.generate({ provider, prompt, references: references.slice(0, 1) });
  const [openUrl, { body: form }] = fetch.mock.calls[1].arguments;
  assert.equal(openUrl, 'https://api.openai.com/v1/images/edits');
  assert.equal(form.get('model'), 'image-test');
  assert.equal(form.getAll('image[]').length, 1);
  assert.equal(form.get('image[]').name, 'reference.png');
  const [arkUrl, { body: json }] = fetch.mock.calls[2].arguments;
  assert.equal(arkUrl, 'https://ark.cn-beijing.volces.com/api/v3/images/generations');
  assert.doesNotMatch(json, /private/);
  const encoded = Buffer.from(await form.get('image[]').arrayBuffer()).toString('base64');
  assert.equal(JSON.parse(json).image, 'data:image/png;base64,' + encoded);
});

test('欠费、审核、服务异常及无效结果不泄露远端原文，不重试、不切换平台', async t => {
  const { api, fetch } = await isolated(t);
  const failed = (status, code) => () => {
    const error = { code, message: 'private-info' };
    return Response.json(status === 200 ? { data: [{ error }] } : { error }, { status });
  };
  for (const [provider, reply, expected] of [
    ['minimax', failed(200, 1008), 402], ['minimax', failed(200, '1027'), 422],
    ['minimax', failed(402), 402], ['minimax', failed(422), 422], ['minimax', failed(200, '1000'), 502],
    ['seedream', failed(403, 'AccountOverdueError'), 402], ['seedream', failed(404), 503],
    ['seedream', failed(400, 'InputImageSensitiveContentDetected'), 422],
    ['seedream', failed(200, 'OutputImageSensitiveContentDetected'), 422],
    ['seedream', () => Response.json({ data: [{ url: 'https://invalid.example' }] }), 502],
    ['openai', failed(429, 'credit_balance_exhausted'), 402], ['openai', failed(429, 'insufficient_quota'), 402],
    ['openai', failed(401), 503], ['openai', failed(429), 429], ['openai', failed(500), 502],
    ['openai', () => new Response('private-info', { status: 403 }), 503],
    ['openai', () => Response.json({ data: [{ b64_json: 'bm90YW5pbWFnZQ==' }] }), 502],
    ['openai', () => { throw new DOMException('private-info', 'TimeoutError'); }, 504],
    ['openai', () => { throw new Error('private-info open-test'); }, 502],
  ]) {
    const before = fetch.mock.callCount();
    fetch.mock.mockImplementationOnce(reply);
    await assert.rejects(api.generate({ provider, prompt }), error => {
      assert.ok(error instanceof StudioError);
      assert.equal(error.status, expected);
      assert.doesNotMatch(error.message, /private-info|mini-test|ark-test|open-test/);
      return true;
    });
    assert.equal(fetch.mock.callCount(), before + 1);
  }
});

test('共享配置只获取指定 OpenAI 密钥，缺失时不可用', async t => {
  const { directory, api, fetch } = await isolated(t, {});
  const path = join(directory, 'local-settings');
  await writeFile(join(directory, '.env'), 'OPENAI_ENV_FILE=' + path);
  assert.equal(api.status().openai, false);
  await writeFile(path, 'OPENAI_API_KEY=for-api\nMINIMAX_API_KEY=not-for-api\nOPENAI_IMAGE_MODEL=ignored');
  assert.deepEqual(api.status(), { minimax:false, seedream:false, openai:true });
  await api.generate({provider:'openai',prompt});
  const req = fetch.mock.calls[0].arguments[1];
  assert.equal(req.headers.Authorization, 'Bearer for-api');
  assert.equal(JSON.parse(req.body).model, 'gpt-image-2');
});
