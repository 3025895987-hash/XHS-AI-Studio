import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { studioRoot } from './catalog.mjs';
import { createStudio } from './index.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const layout = { title: '', subtitle: '', align: 'left', fontSize: 84, x: 6, y: 64 };
const image = { provider: 'minimax', account: 'hub', prompt: '落日下的球场', ratio: '3:4', layout };

test('工作台图片 API 路由', async t => {
  const direct = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected external request'));
  const tmp = join(studioRoot, 'tmp');
  await mkdir(tmp, { recursive: true });
  const dataDir = await mkdtemp(join(tmp, 'image-routes-'));
  const codex = {
    status: t.mock.fn(async () => ({ codex: false, message: '未安装 Codex' })),
    generate: t.mock.fn(async () => assert.fail('Unexpected Codex generation')),
    writeCopy: t.mock.fn(async () => assert.fail('Unexpected copy generation')),
  };
  const available = { minimax: true, seedream: true, openai: true };
  const imageApi = { status: () => ({ ...available }), generate: t.mock.fn(async () => png) };
  const { app, db } = createStudio({ dataDir, codex, imageApi });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); db.close(); });
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function api(path, body, expected = 200, from = origin) {
    const headers = { origin: from };
    if (body && !(body instanceof FormData)) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const res = await direct(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET', body, headers, redirect: 'manual',
    });
    const result = await res.json();
    assert.equal(res.status, expected, path + ' ' + (result.error ?? res.status));
    return result;
  }
  async function finish(id, expected = 'done') {
    for (let i = 0; i < 200; i++) {
      const job = await api('generate/' + id);
      if (job.status !== 'running') {
        assert.equal(job.status, expected, job.error);
        return job;
      }
      await delay(10);
    }
    assert.fail('Timed out waiting for image job');
  }

  const form = new FormData();
  for (let i = 0; i < 10; i++) form.append('files', new Blob([png]), 'private-' + i + '.png');
  const { assets } = await api('assets', form, 201);
  const refs = assets.map(({ id }, i) => ({ id, roles: ['构图', '光影'], note: '参考要求' + i }));

  await t.test('未配置密钥、跨站请求、错误模式和超限参考图均不启动任务', async () => {
    available.openai = false;
    try {
      assert.deepEqual(await api('image-providers'), { ...await codex.status(), ...available });
      await api('generate', { ...image, provider: 'openai', apiKey: 'ignored' }, 503);
    } finally {
      available.openai = true;
    }
    assert.equal((await api('image-providers')).openai, true);
    await api('generate', image, 403, 'https://other.example');
    for (const patch of [
      { provider: 'unknown' }, { provider: undefined }, { mode: 'poster' }, { prompt: ' ' },
      { references: refs }, { references: [refs[0], refs[0]] },
      { provider: 'seedream', references: refs.slice(0, 2) },
      { provider: 'openai', references: refs.slice(0, 2) },
    ]) await api('generate', { ...image, ...patch }, 400);
    await api('generate', { ...image, references: [{ id: 'unknown' }] }, 404);
    assert.equal(imageApi.generate.mock.callCount(), 0);
  });

  await t.test('没有 Codex 也能直接生成，任务轮询与并发提交不会产生重复调用', async () => {
    codex.status.mock.mockImplementationOnce(async () => { throw new Error('local diagnostic'); });
    const { codex: connected, message, ...providers } = await api('image-providers');
    assert.equal(connected, false);
    assert.doesNotMatch(message, /local diagnostic/);
    assert.deepEqual(providers, available);
    const pending = Promise.withResolvers();
    imageApi.generate.mock.mockImplementationOnce(() => pending.promise);
    const { id } = await api('generate', image, 202);
    try {
      assert.equal((await api('generate/' + id)).status, 'running');
      for (const provider of ['minimax', 'openai', 'codex'])
        await api('generate', { ...image, provider }, 429);
      await api('copy', { account: image.account, prompt: image.prompt }, 429);
    } finally {
      pending.resolve(png);
    }
    const job = await finish(id);
    assert.deepEqual(await api('generate/' + id), job);
    assert.equal(imageApi.generate.mock.callCount(), 1);
    assert.deepEqual(imageApi.generate.mock.calls[0].arguments[0], {
      provider: image.provider, prompt: image.prompt, references: [],
    });
  });

  await t.test('上游异常不外泄、不换平台重试、不创建结果，释放任务位', async () => {
    const before = await api('library');
    imageApi.generate.mock.mockImplementationOnce(async () => { throw new Error('private upstream detail'); });
    const calls = imageApi.generate.mock.callCount();
    const { id } = await api('generate', { ...image, provider: 'openai' }, 202);
    const job = await finish(id, 'failed');
    assert.ok(job.error);
    assert.doesNotMatch(JSON.stringify(job), /private upstream detail/);
    assert.equal(imageApi.generate.mock.callCount(), calls + 1);
    assert.equal(imageApi.generate.mock.calls.at(-1).arguments[0].provider, 'openai');
    const after = await api('library');
    assert.deepEqual(after.assets, before.assets);
    assert.deepEqual(after.generations, before.generations);
  });

  await t.test('仅传选中的参考图与指令，保存图片来源并保留原稿图层和文案', async () => {
    const page = {
      ...layout, pageKey: 'cover', title: '画面主标题', subtitle: '副标题', ratio: image.ratio,
      imageId: refs[9].id, brand: '店名', logoId: refs[9].id, color: '#ffffff', shade: 20,
      zoom: 1, offsetX: 50, offsetY: 50,
      blocks: [{ label: '日期', text: '下周六', x: 8, y: 76, color: '#ffffff', fontSize: 48, align: 'left' }],
    };
    const draft = { title: '内部稿', account: image.account, noteTitle: '笔记标题',
      caption: '笔记正文', status: 'draft', pages: [page] };
    for (const provider of ['minimax', 'seedream', 'openai']) {
      const references = refs.slice(0, provider === 'minimax' ? 9 : 1).reverse();
      const { id } = await api('generate', {
        ...image, layout: page, mode: 'background', draft, provider, guide: '内部资料',
        references: references.map(ref => ({ ...ref, path: 'untrusted', instruction: 'ignored' })),
      }, 202);
      const job = await finish(id);
      assert.deepEqual(imageApi.generate.mock.calls.at(-1).arguments[0], {
        provider, prompt: image.prompt,
        references: references.map(ref => ({
          path: join(dataDir, 'images', ref.id + '.png'), instruction: '构图、光影：' + ref.note,
        })),
      });
      assert.ok(job.copy == null && job.poster == null);
      const { asset } = job;
      assert.equal(asset.generation.provider, provider);
      assert.equal(asset.generation.skills, undefined);
      assert.deepEqual(asset.generation.references, references);
      assert.deepEqual((await api('library')).assets.find(item => item.id === asset.id), asset);
      const { project } = await api('generations/' + asset.id);
      assert.deepEqual(project, { ...draft, prompt: image.prompt, pages: [{ ...page, imageId: asset.id }] });
    }
  });
  assert.equal(codex.generate.mock.callCount(), 0);
  assert.equal(codex.writeCopy.mock.callCount(), 0);
});
