import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { strFromU8, unzipSync } from 'fflate';
import sharp from 'sharp';
import { studioRoot } from './catalog.mjs';
import { createImageApi } from './image-api.mjs';
import { createStudio } from './index.mjs';

test('仅使用 OpenAI API 从品牌分析到图文排版、看图配文、改稿和导出', async t => {
  const direct = globalThis.fetch;
  const blocked = t.mock.fn(() => assert.fail('不应调用 Codex、浏览器或外网'));
  t.mock.method(globalThis, 'fetch', blocked);
  const tmp = join(studioRoot, 'tmp');
  await mkdir(tmp, { recursive: true });
  const directory = await mkdtemp(join(tmp, 'api-workflow-'));
  const env = { OPENAI_TEXT_MODEL: 'test-text', OPENAI_IMAGE_MODEL: 'test-image' };
  const key = 'sk-proj-' + randomUUID();
  const url = 'https://www.xiaohongshu.com/user/profile/690000000000000000000001';
  const size = { width: 240, height: 320 };
  const png = background => sharp({ create: { ...size, channels: 3, background } }).png().toBuffer();
  const post = { noteId: '610000000000000000000001', title: '初夏的果园', caption: '早上刚下过雨。', images: [await png('#287044')] };
  const profile = {
    industry: '生鲜', positioning: '果园直送', colors: ['#287044'], visualStyle: '近景', copyStyle: '口语',
    imageSkill: '从叶片缝隙透出光斑。', copySkill: '先写采摘时的触感。',
  };
  const poster = { title: '鲜橙采摘日', x: 10, y: 10, align: 'left', fontSize: 84, blocks: [] };
  const initial = { noteTitle: '橙子熟啦', caption: '来果园一起摘橙子吧。' };
  const caption = { noteTitle: '藏在叶子里的橙子', caption: '轻轻一扭，橙子就落在手心。' };
  const revised = { noteTitle: '摘橙子', caption: '轻轻一扭，满手橙香。' };
  const replies = [profile, { ...initial, poster }, caption, revised];
  const generated = await png('#FF8822');
  const upstream = t.mock.fn(async endpoint => {
    if (endpoint === 'https://api.openai.com/v1/images/edits')
      return Response.json({ data: [{ b64_json: generated.toString('base64') }] });
    assert.equal(endpoint, 'https://api.openai.com/v1/responses');
    return Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant', status: 'completed',
      content: [{ type: 'output_text', text: JSON.stringify(replies.shift()) }] }] });
  });
  const { app, db } = createStudio({
    dataDir: join(directory, 'data'), imageApi: createImageApi({ directory, env, fetch: upstream }),
    codex: { status: blocked, generate: blocked, writeCopy: blocked }, analyzeBrand: blocked, openXhs: blocked,
    collectBrand: async () => ({ name: '鲜橙果园', posts: [post], url }),
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); db.close(); });
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function api(path, body, expected = 200, method = body ? 'POST' : 'GET') {
    const response = await direct(origin + '/api/' + path, {
      method, body: JSON.stringify(body), redirect: 'manual',
      headers: { origin, 'content-type': 'application/json' },
    });
    assert.equal(response.status, expected, path);
    if (path === 'export') return unzipSync(new Uint8Array(await response.arrayBuffer()));
    return response.json();
  }
  async function finish(path) {
    for (let i = 0; i < 300; i++) {
      const data = await api(path);
      const job = data.job ?? data;
      if (job.status === 'running') { await delay(20); continue; }
      assert.equal(job.status, 'done', job.error);
      assert.equal(job.warning, undefined);
      return job;
    }
    assert.fail(path + ' 超时');
  }

  assert.equal((await api('image-providers?mode=api')).openai, false);
  assert.equal((await api('keys/openai', { key }, 200, 'PUT')).openai.source, 'workspace');
  assert.equal(upstream.mock.callCount(), 0);
  assert.deepEqual(await api('image-providers?mode=api'), { openai: true, minimax: false, seedream: false });
  const provider = 'openai';
  const { job } = await api('brand-import', { provider, input: url }, 202);
  await finish('brand-import/jobs/' + job.id);
  const { account } = await api('brand-import/activate', { id: job.id });
  const [pic] = (await api('library')).posts.find(p => p.account === account).images;
  const prompt = '周末鲜橙采摘';
  const { id } = await api('generate', {
    provider, account, mode: 'poster', prompt, size, references: [{ id: pic.id, roles: ['排版'] }],
    layout: { title: '', subtitle: '', x: 10, y: 10, align: 'left', fontSize: 84 },
  }, 202);
  const { asset, copy } = await finish('generate/' + id);
  assert.deepEqual(copy, initial);
  const { project: draft } = await api('generations/' + asset.id);
  assert.equal(draft.pages[0].title, poster.title);
  assert.equal(draft.pages[0].imageId, asset.id);
  const request = { provider, account, imageIds: [draft.pages[0].imageId] };
  const { copy: previous } = await api('copy', request);
  assert.deepEqual(previous, caption);
  const { copy: final } = await api('copy', { ...request, prompt: '改短一点', previous });
  assert.deepEqual(final, revised);
  const { project } = await api('projects', { ...draft, title: '果园新稿', ...final }, 201);
  const files = await api('export', { project, format: 'zip' });
  assert.deepEqual(Object.keys(files).sort(), ['01.png', '01.psd', 'caption.txt']);
  const { width, height } = await sharp(files['01.png']).metadata();
  assert.deepEqual({ width, height }, size);
  assert.equal(strFromU8(files['01.psd'].subarray(0, 4)), '8BPS');
  assert.equal(strFromU8(files['caption.txt']), revised.noteTitle + '\n\n' + revised.caption);

  assert.equal(blocked.mock.callCount(), 0);
  assert.equal(upstream.mock.callCount(), 5);
  const [analysis, render, plan, write, edit] = upstream.mock.calls.map(({ arguments: [, init] }) => {
    assert.ok(init.headers.Authorization === 'Bearer ' + key);
    if (init.body instanceof FormData) return init.body;
    const body = JSON.parse(init.body);
    assert.equal(body.model, env.OPENAI_TEXT_MODEL);
    return body.input[0].content;
  });
  assert.ok(analysis[0].text.includes(post.caption));
  assert.equal(render.get('model'), env.OPENAI_IMAGE_MODEL);
  assert.ok(render.get('image[]').size);
  assert.ok(render.get('prompt').includes(prompt) && render.get('prompt').includes(profile.imageSkill));
  assert.ok(plan[0].text.includes(profile.copySkill) && write[0].text.includes(profile.copySkill));
  assert.deepEqual([analysis, plan, write, edit].map(parts => parts.filter(p => p.type === 'input_image').length),
    [1, 2, 1, 1]);
  assert.equal(write[1].image_url, edit[1].image_url);
  assert.ok(edit[0].text.includes(previous.caption) && edit[0].text.includes('改短一点'));
});
