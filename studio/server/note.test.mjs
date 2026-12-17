import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { basename, join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { studioRoot, StudioError } from './catalog.mjs';

const buffer = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const copy = { noteTitle: '周末见，双打搭档！', caption: '球落在两人中间，谁先喊「我来」？\n\n#网球 #双打' };
const brief = { account: 'hub', prompt: '周末双打体验课', imageIds: [] };
const image = {
  provider: 'codex', account: 'hub', prompt: brief.prompt, ratio: '3:4',
  layout: { title: '画面主标题', subtitle: '', align: 'left', fontSize: 84, x: 6, y: 64 },
};
const slide = imageId => ({
  imageId, ratio: image.ratio, ...image.layout, color: '#ffffff', shade: 20,
  zoom: 1, offsetX: 50, offsetY: 50, brand: 'UNION HUB', logoId: '',
});

test('本机工作台图文创作', async t => {
  // Only the loopback test client can make HTTP requests. Never launch a real Codex process.
  const direct = globalThis.fetch;
  const blocked = () => assert.fail('Unexpected provider call');
  t.mock.method(globalThis, 'fetch', blocked);
  for (const key of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'])
    t.mock.method(childProcess, key, blocked);
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const { createStudio } = await import('./index.mjs');
  const tmp = join(studioRoot, 'tmp');
  await mkdir(tmp, { recursive: true });
  const dataDir = await mkdtemp(join(tmp, 'note-'));
  const codex = {
    status: async () => ({ codex: true, message: '' }),
    generate: t.mock.fn(async () => ({ buffer, copy })),
    writeCopy: t.mock.fn(async () => copy),
  };
  const { app, db } = createStudio({ dataDir, codex });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); db.close(); });
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function api(path, body, status = 200, method = body ? 'POST' : 'GET') {
    const headers = { origin };
    if (body && !(body instanceof FormData)) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const res = await direct(origin + '/api/' + path, { method, body, headers, redirect: 'manual' });
    const result = await res.json();
    assert.equal(res.status, status, path + ' ' + (result.error ?? res.status));
    return result;
  }
  async function completed(id) {
    for (let i = 0; i < 200; i++) {
      const job = await api('generate/' + id);
      if (job.status !== 'running') {
        assert.equal(job.status, 'done', job.error);
        return job;
      }
      await delay(10);
    }
    assert.fail('Timed out waiting for mocked generation');
  }
  const files = new FormData();
  for (let i = 0; i < 20; i++) files.append('files', new Blob([buffer]), 'private-' + i + '.png');
  const { assets } = await api('assets', files, 201);
  const ids = assets.map(a => a.id);
  const [unionBrand, hubBrand] = (await api('library')).brands;
  await api('brands/union', { ...unionBrand, copySamples: '优尼恩范文' }, 200, 'PUT');
  await api('brands/hub', { ...hubBrand, copySamples: '球馆范文' }, 200, 'PUT');
  await api('brands/hub', { ...hubBrand, copySamples: '字'.repeat(4001) }, 400, 'PUT');

  await t.test('输入无效或图片不存在时不启动生成', async () => {
    for (const patch of [
      { account: 'other' }, { prompt: 42 }, { prompt: '球'.repeat(2001) }, { prompt: '  ' },
      { imageIds: ids[0] }, { imageIds: [null] }, { imageIds: [...ids, ids[0]] },
    ]) await api('copy', { ...brief, ...patch }, 400);
    await api('copy', { ...brief, imageIds: [ids[0], '../unknown'] }, 404);
    await api('generate', { ...image, account: 'other' }, 400);
    assert.equal(codex.writeCopy.mock.callCount(), 0);
    assert.equal(codex.generate.mock.callCount(), 0);
  });

  await t.test('按账号选取风格，只传选中图片并保留页序，支持单独给主题或图片', async () => {
    for (const account of ['union', 'hub']) {
      const result = await api('copy', { ...brief, account });
      assert.deepEqual(result.copy, copy);
      const [input] = codex.writeCopy.mock.calls.at(-1).arguments;
      assert.equal(input.account, account);
      assert.equal(input.prompt, brief.prompt);
      assert.match(input.guide, account === 'hub' ? /UNION HUB 张家港/ : /UNION 优尼恩/);
      assert.deepEqual(input.pictures, []);
    }
    const [union, hub] = codex.writeCopy.mock.calls.map(call => call.arguments[0]);
    assert.notEqual(union.guide, hub.guide);
    assert.match(union.guide, /优尼恩范文/);
    assert.doesNotMatch(union.guide, /球馆范文/);
    assert.match(hub.guide, /球馆范文/);
    assert.doesNotMatch(hub.guide, /优尼恩范文/);
    for (const imageIds of [[ids[8], ids[1]], [...ids].reverse()]) {
      await api('copy', { ...brief, prompt: '', imageIds });
      const [input] = codex.writeCopy.mock.calls.at(-1).arguments;
      assert.deepEqual(input.pictures.map(p => basename(p.path, '.png')), imageIds);
      assert.doesNotMatch(JSON.stringify(input), /private-\d+\.png/);
    }
  });

  await t.test('再写一版只使用本次提交的上一稿，不进入后续写作和素材库', async () => {
    const previous = { noteTitle: '春节网球大战', caption: '红流苏挂在球场两边。\n试改版本' };
    await api('copy', { ...brief, prompt: '', previous });
    const last = () => codex.writeCopy.mock.calls.at(-1).arguments[0];
    assert.ok(last().guide.includes(JSON.stringify(previous)));
    assert.doesNotMatch(JSON.stringify(last().skills), /试改版本/);
    await api('copy', brief);
    assert.doesNotMatch(last().guide, /试改版本/);
    assert.doesNotMatch(JSON.stringify(await api('library')), /试改版本/);
    await api('copy', { ...brief, previous: { ...previous, caption: '字'.repeat(20001) } }, 400);
    await api('copy', { ...brief, previous: 'bad' }, 400);
  });

  await t.test('生成任务同时返回图文，配文不写入素材，缺少配文时保留底图', async () => {
    const pending = Promise.withResolvers();
    codex.generate.mock.mockImplementationOnce(async (input, progress) => {
      progress('正在生成图文');
      return pending.promise;
    });
    const { id } = await api('generate', image, 202);
    try {
      const job = await api('generate/' + id);
      assert.equal(job.status, 'running');
      assert.equal(job.stage, '正在生成图文');
      await api('copy', brief, 429);
      await api('generate', image, 429);
    } finally {
      pending.resolve({ buffer, copy });
    }
    const done = await completed(id);
    assert.deepEqual(done.copy, copy);
    assert.equal(done.poster, null, '已有画面文字默认不改排版');
    const [input] = codex.generate.mock.calls[0].arguments;
    assert.equal(input.account, image.account);
    assert.equal(input.prompt, image.prompt);
    assert.match(input.guide, /UNION HUB 张家港/);
    assert.match(input.guide, /球馆范文/);
    assert.doesNotMatch(input.guide, /优尼恩范文/);
    assert.deepEqual(await api('generate/' + id), done);
    assert.equal(done.asset.account, 'hub');
    assert.equal(done.asset.kind, 'generated');
    assert.doesNotMatch(JSON.stringify(done.asset), /noteTitle|caption|双打搭档/);
    codex.generate.mock.mockImplementationOnce(async () => ({ buffer, copy: null }));
    const partial = await completed((await api('generate', {
      ...image, layout:{...image.layout,title:''}
    }, 202)).id);
    assert.equal(partial.copy, null);
    assert.equal(partial.poster, null);
    assert.equal(partial.record.slide.title, '');
    assert.equal(partial.asset.poster, undefined);
    assert.notEqual(partial.asset.id, done.asset.id);
    const library = await api('library');
    assert.deepEqual(library.assets.filter(a => a.kind === 'generated'), [partial.asset, done.asset]);
    assert.deepEqual(library.projects, []);
    assert.equal(codex.generate.mock.callCount(), 2);
  });

  await t.test('未手动保存的生成稿按页面留存，重开服务后能取回整篇和对应文案', async () => {
    const draft = { title:'双打招募', ...copy, account:'hub', originalPrompt:'约球', status:'ready',
      pages:[slide(ids[0]), { ...slide(ids[1]), pageKey:'page-2', title:'第一版',
        blocks:[{label:'分组', text:'训练营', x:8, y:76, color:'#ffffff', fontSize:48, align:'left'}] }] };
    const body = { ...image, draft, at:1, mode:'background' };
    await api('generate', { ...body, at:2 }, 400);
    await api('generate', { ...body, account:'union' }, 400);
    const one = await completed((await api('generate', body, 202)).id);
    assert.equal(codex.generate.mock.calls.at(-1).arguments[0].draft, undefined);
    draft.pages[1].title = '第二版';
    const two = await completed((await api('generate', { ...body, prompt:'第二版要求' }, 202)).id);
    assert.equal(one.record.version, 1);
    assert.equal(two.record.version, 2);
    assert.equal(two.record.slide.title, '第二版');
    assert.deepEqual((await api('library')).generations.slice(0,2), [two.record, one.record]);
    const { project, record } = await api('generations/' + one.asset.id);
    assert.equal(record.at, 1);
    assert.deepEqual(record.slide, project.pages[1]);
    assert.equal(project.pages[1].title, '第一版');
    assert.equal(project.pages[1].imageId, one.asset.id);
    assert.deepEqual(project.pages[1].blocks, draft.pages[1].blocks);
    assert.deepEqual(project.pages[0], draft.pages[0]);
    assert.equal(project.caption, copy.caption);
    assert.equal(project.originalPrompt, '约球');
    assert.equal(project.prompt, image.prompt);
    assert.equal(project.status, 'draft');
    assert.deepEqual((await api('library')).projects, []);
    await api('generations/unknown', undefined, 404);
    const again = createStudio({dataDir, codex});
    const reloaded = again.app.listen(0, '127.0.0.1');
    await once(reloaded, 'listening');
    try {
      const res = await direct('http://127.0.0.1:' + reloaded.address().port + '/api/generations/' + one.asset.id);
      assert.deepEqual(await res.json(), {project, record});
    } finally {
      reloaded.close(); reloaded.closeAllConnections(); again.db.close();
    }
  });

  await t.test('单独配文也占用同一个任务位，失败后可重新发起', async () => {
    const started = Promise.withResolvers(), pending = Promise.withResolvers();
    codex.writeCopy.mock.mockImplementationOnce(async () => {
      started.resolve();
      return pending.promise;
    });
    const writing = api('copy', brief);
    try {
      await Promise.race([started.promise, writing.then(() => assert.fail('Missing copy call'))]);
      await api('generate', image, 429);
      await api('copy', brief, 429);
    } finally {
      pending.resolve(copy);
    }
    assert.deepEqual((await writing).copy, copy);
    codex.writeCopy.mock.mockImplementationOnce(async () => { throw new StudioError('生成中断', 422); });
    await api('copy', brief, 422);
    codex.writeCopy.mock.mockImplementationOnce(async () => ({ ...copy, caption: '' }));
    await api('copy', brief, 502);
    assert.deepEqual((await api('copy', brief)).copy, copy);
  });

  await t.test('图、画面文字和笔记文案按版本一起保存，允许清空且拒绝过期写入', async () => {
    const draft = { title: '内部作品名', ...copy, account: 'hub', status: 'draft', pages: [slide(ids[0])] };
    const { project: one } = await api('projects', draft, 201);
    assert.equal(one.noteTitle, copy.noteTitle);
    assert.equal(one.caption, copy.caption);
    const path = 'projects/' + one.id;
    const edited = { ...one, noteTitle: '约上搭档🎾', caption: '手动修改第一段\n\n第二段 #双打',
      pages: [{ ...slide(ids[1]), title: '手改封面' }] };
    const { project: two } = await api(path, edited, 200, 'PUT');
    assert.equal(two.title, draft.title);
    assert.equal(two.noteTitle, edited.noteTitle);
    assert.equal(two.caption, edited.caption);
    assert.deepEqual(two.pages, edited.pages);
    await api(path, one, 409, 'PUT');
    await api(path, { ...two, noteTitle: '球'.repeat(501) }, 400, 'PUT');
    const { project: three } = await api(path, { ...two, noteTitle: '', caption: '' }, 200, 'PUT');
    assert.equal(three.noteTitle, '');
    assert.equal(three.caption, '');
    assert.equal(three.revision, 3);
    assert.deepEqual((await api('library')).projects, [three]);
    assert.deepEqual((await api(path + '/versions')).versions, [three, two, one]);
  });

  await t.test('作品改名、改写和清空提示词时，各版本独立保留首页原文', async () => {
    const originalPrompt = '  春节网球大战\n上午训练营，下午双打团赛。  ';
    const draft = { title: '招募海报', ...copy, account: 'hub', status: 'draft', pages: [slide('')],
      originalPrompt, prompt: originalPrompt };
    const { project: one } = await api('projects', draft, 201);
    assert.equal(one.originalPrompt, originalPrompt);
    assert.equal(one.prompt, originalPrompt);
    const path = 'projects/' + one.id;
    const edited = { ...one, title: '内部版本', prompt: '  改成元宵夜场\n保留底部报名区。\n' };
    const { project: two } = await api(path, edited, 200, 'PUT');
    assert.equal(two.title, edited.title);
    assert.equal(two.prompt, edited.prompt);
    assert.equal(two.originalPrompt, originalPrompt);
    assert.deepEqual((await api('library')).projects.find(p => p.id === one.id), two);
    const { project: three } = await api(path, { ...two, prompt: '' }, 200, 'PUT');
    assert.equal(three.prompt, '');
    assert.equal(three.originalPrompt, originalPrompt);
    assert.deepEqual((await api('library')).projects.find(p => p.id === one.id), three);
    assert.deepEqual((await api(path + '/versions')).versions, [three, two, one]);
  });

  await t.test('创作提示词和原文分别允许空文本或最多 2000 个字符', async () => {
    const draft = { title: '提示词长度检查', ...copy, account: 'hub', status: 'draft', pages: [slide('')] };
    for (const key of ['prompt', 'originalPrompt']) {
      for (const value of ['', '球'.repeat(2000)]) {
        const { project } = await api('projects', { ...draft, [key]: value }, 201);
        assert.equal(project[key], value);
      }
      for (const invalid of [null, 123, '球'.repeat(2001)])
        await api('projects', { ...draft, [key]: invalid }, 400);
    }
  });

  await t.test('旧版本缺少笔记标题时沿用作品名，兼容旧客户端保存', async () => {
    const legacy = { title: '原作品名', caption: '原正文', account: 'union', status: 'draft', pages: [slide('')] };
    const old = { ...legacy, id: 'legacy', revision: 1, updatedAt: new Date().toISOString() };
    db.prepare('INSERT INTO versions VALUES (?, ?, ?)').run(old.id, old.revision, JSON.stringify(old));
    const expected = { ...old, noteTitle: old.title };
    assert.deepEqual((await api('library')).projects.find(p => p.id === old.id), expected);
    assert.deepEqual((await api('projects/legacy/versions')).versions, [expected]);
    const { project } = await api('projects', legacy, 201);
    assert.equal(project.noteTitle, legacy.title);
    assert.equal(Object.hasOwn(project, 'prompt'), false);
    assert.equal(Object.hasOwn(project, 'originalPrompt'), false);
  });
});
