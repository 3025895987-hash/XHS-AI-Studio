import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { studioRoot, StudioError } from './catalog.mjs';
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
  const copy = { noteTitle: '周末来打双打', caption: '傍晚在球场见。' };
  const poster = { ...layout, title: '落日双打', y: 8,
    blocks: [{ label: '场次', text: '周末场', x: 10, y: 65, fontSize: 48, align: 'left' }] };
  const editorial = {
    planPoster: t.mock.fn(async () => ({ copy, poster })),
    writeCopy: t.mock.fn(async () => copy),
  };
  const imageApi = { status: () => ({ ...available }), generate: t.mock.fn(async () => png), editorial };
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
  const fullDraft = { ...image, provider: 'openai', mode: 'poster' };

  await t.test('API 模式只检查各平台配置，不探测 Codex 或启动创作', async () => {
    assert.deepEqual(await api('image-providers?mode=api'), available);
    assert.equal(codex.status.mock.callCount(), 0);
    assert.equal(imageApi.generate.mock.callCount(), 0);
    assert.equal(editorial.planPoster.mock.callCount(), 0);
    assert.equal(editorial.writeCopy.mock.callCount(), 0);
  });

  await t.test('未配置密钥、跨站请求、错误模式和超限参考图均不启动任务', async () => {
    available.openai = false;
    try {
      await api('copy', {provider:'openai', account:image.account, prompt:image.prompt}, 503);
      assert.equal(editorial.writeCopy.mock.callCount(), 0);
      assert.deepEqual(await api('image-providers'), { ...await codex.status(), ...available });
      await api('generate', { ...image, provider: 'openai', apiKey: 'ignored' }, 503);
      await api('generate', fullDraft, 503);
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
    const { id } = await api('generate', fullDraft, 202);
    const job = await finish(id, 'failed');
    assert.ok(job.error);
    assert.doesNotMatch(JSON.stringify(job), /private upstream detail/);
    assert.equal(imageApi.generate.mock.callCount(), calls + 1);
    assert.equal(imageApi.generate.mock.calls.at(-1).arguments[0].provider, 'openai');
    assert.equal(editorial.planPoster.mock.callCount(), 0);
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
  assert.equal(editorial.planPoster.mock.callCount(), 0);
  assert.equal(editorial.writeCopy.mock.callCount(), 0);

  await t.test('OpenAI 完整初稿只生成一张底图，按当前品牌排版，重开后文字和配文仍可编辑', async () => {
    const calls = imageApi.generate.mock.callCount();
    const references = [{ ...refs[0], roles: ['排版'] }];
    const { id } = await api('generate', { ...fullDraft, references, brief: '未经处理的请求' }, 202);
    const job = await finish(id);
    assert.deepEqual(await api('generate/' + id), job);
    assert.equal(job.warning, undefined);
    assert.equal(imageApi.generate.mock.callCount(), calls + 1);
    const [render] = imageApi.generate.mock.calls.at(-1).arguments;
    assert.equal(render.provider, 'openai');
    assert.ok(render.brief.includes(image.prompt) && render.brief.includes('无字底图'));
    assert.doesNotMatch(render.brief, /未经处理的请求/);
    assert.equal(editorial.planPoster.mock.callCount(), 1);
    const [plan, buffer] = editorial.planPoster.mock.calls[0].arguments;
    assert.deepEqual(buffer, png);
    assert.equal(plan.brand.account, image.account);
    assert.equal(plan.references[0].id, refs[0].id);
    assert.ok(plan.guide && plan.imageGuide);
    assert.deepEqual(job.asset.generation.skills, { image: plan.skills.image.name, copy: plan.skills.copy.name });
    assert.equal(job.asset.generation.provider, 'openai');
    assert.deepEqual(job.copy, copy);
    const { project } = await api('generations/' + job.asset.id);
    assert.equal(project.noteTitle, copy.noteTitle);
    assert.equal(project.caption, copy.caption);
    assert.equal(project.pages[0].imageId, job.asset.id);
    assert.equal(project.pages[0].title, poster.title);
    assert.equal(project.pages[0].blocks[0].text, poster.blocks[0].text);
  });

  await t.test('排版失败保留已生成底图、原画面字和配文，不重发请求或切换服务', async () => {
    const calls = imageApi.generate.mock.callCount();
    const page = { ...layout, title: '原画面字', pageKey: 'keep-text', ratio: image.ratio,
      imageId: refs[0].id, brand: '', logoId: '', color: '#ffffff', shade: 20, zoom: 1, offsetX: 50, offsetY: 50 };
    const draft = { account: image.account, title: '原稿', status: 'draft',
      noteTitle: '原标题', caption: '原正文', pages: [page] };
    editorial.planPoster.mock.mockImplementationOnce(async () => { throw new Error('private upstream detail'); });
    const { id } = await api('generate', { ...fullDraft, layout: page, draft }, 202);
    const job = await finish(id);
    assert.ok(job.warning && !job.poster && !job.copy);
    assert.doesNotMatch(JSON.stringify(job), /private upstream detail/);
    assert.equal(imageApi.generate.mock.callCount(), calls + 1);
    assert.equal(imageApi.generate.mock.calls.at(-1).arguments[0].provider, 'openai');
    assert.equal(editorial.planPoster.mock.callCount(), 2);
    assert.equal(editorial.writeCopy.mock.callCount(), 0);
    assert.notEqual(job.asset.id, page.imageId);
    assert.deepEqual(Buffer.from(await (await direct(origin + job.asset.url)).arrayBuffer()), png);
    const { project } = await api('generations/' + job.asset.id);
    assert.deepEqual(project, { ...draft, prompt: image.prompt, pages: [{ ...page, imageId: job.asset.id }] });
  });

  await t.test('独立改写配文只用指定的 OpenAI 服务，保留上一版要求，失败不再生图或转到 Codex', async () => {
    const calls = imageApi.generate.mock.callCount();
    const request = { provider: 'openai', account: image.account, prompt: '改短一点',
      previous: { noteTitle: '输入标题', caption: '输入正文' }, imageIds: [refs[1].id] };
    await api('copy', { ...request, provider: 'minimax' }, 400);
    assert.deepEqual(await api('copy', request), { copy });
    assert.equal(editorial.writeCopy.mock.callCount(), 1);
    const [input] = editorial.writeCopy.mock.calls[0].arguments;
    assert.equal(input.prompt, request.prompt);
    assert.ok(input.guide.includes(request.previous.caption));
    assert.deepEqual(input.pictures, [{ path: join(dataDir, 'images', refs[1].id + '.png') }]);
    editorial.writeCopy.mock.mockImplementationOnce(async () => { throw new StudioError('请检查 OpenAI API 余额', 402); });
    await api('copy', request, 402);
    assert.equal(editorial.writeCopy.mock.callCount(), 2);
    assert.equal(editorial.planPoster.mock.callCount(), 2);
    assert.equal(imageApi.generate.mock.callCount(), calls);
  });
  await t.test('排版标题不可用时，不把新配文写入旧稿快照', async () => {
    const page = { ...layout, title:'原画面字', ratio:image.ratio, imageId:refs[0].id,
      brand:'', logoId:'', color:'#ffffff', shade:0, zoom:1, offsetX:50, offsetY:50 };
    const draft = { account:image.account, title:'原稿', status:'draft',
      noteTitle:'原标题', caption:'原正文', pages:[page] };
    editorial.planPoster.mock.mockImplementationOnce(async () => ({copy, poster:{...poster, title:'字'.repeat(49)}}));
    const { id } = await api('generate', {...fullDraft, layout:page, draft}, 202);
    const job = await finish(id);
    assert.match(job.warning, /排版/);
    assert.ok(!job.poster && !job.copy);
    const { project } = await api('generations/' + job.asset.id);
    assert.equal(project.pages[0].imageId, job.asset.id);
    assert.equal(project.pages[0].title, page.title);
    assert.equal(project.noteTitle, draft.noteTitle);
    assert.equal(project.caption, draft.caption);
  });
  assert.equal(codex.generate.mock.callCount(), 0);
  assert.equal(codex.writeCopy.mock.callCount(), 0);
});
