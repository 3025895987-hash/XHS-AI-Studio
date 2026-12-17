import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import { studioRoot, StudioError } from './catalog.mjs';
import { createStudio } from './index.mjs';

const url = 'https://www.xiaohongshu.com/user/profile/690000000000000000000001';
const short = 'https://xhslink.com/o/fruitExample';
const input = '@新鲜果园 在小红书收获了12次赞与收藏，点击链接或复制口令查看Ta的主页>> ' + short + '。';
const profile = {
  industry: '生鲜', positioning: '产地直送的小果园', colors: ['#FA893C', '#267849', '#F3E8D1'],
  visualStyle: '连枝带叶的果子特写。', copyStyle: '果农口述，短句分行。',
  imageSkill: '从叶片的缝隙透出光斑。', copySkill: '写出采摘时手心的触感。',
};
const copy = { noteTitle: '又到了摘橙子的季节', caption: '今年的橙子熟啦。' };
const direct = globalThis.fetch;
const endpoint = '/api/brand-import';

// Exercise the public HTTP routes, including restarts, with no real network, browser or model.
async function workbench(t) {
  const tmp = join(studioRoot, 'tmp');
  await mkdir(tmp, { recursive: true });
  const dataDir = await mkdtemp(join(tmp, 'brand-flow-'));
  const pixels = await Promise.all(profile.colors.map(background =>
    sharp({ create: { width: 48, height: 64, channels: 3, background } }).png().toBuffer()));
  const posts = [
    { noteId: '610000000000000000000001', title: '今天摘橙子', caption: '小路通到果园。\n#橙子', images: pixels.slice(0, 2) },
    { noteId: '610000000000000000000002', title: '雨后的果园', caption: '第一滴雨。', images: pixels.slice(2) },
  ];
  const collected = { name: '新鲜果园', posts, url };
  const collectBrand = t.mock.fn(async () => collected);
  const analyzeBrand = t.mock.fn(async () => profile);
  const codex = {
    writeCopy: t.mock.fn(async () => copy),
    generate: t.mock.fn(async () => ({ buffer: pixels[0], copy })),
  };
  let origin, server, db;
  function close() {
    if (!server) return;
    server.close();
    server.closeAllConnections();
    db.close();
    server = null;
  }
  async function restart() {
    close();
    const studio = createStudio({ dataDir, collectBrand, analyzeBrand, codex,
      openXhs: () => assert.fail('真实采集不应启动') });
    db = studio.db;
    server = studio.app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
  }
  t.after(close);
  await restart();
  async function request(path, body, method = body ? 'POST' : 'GET') {
    const headers = { origin };
    if (body) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(body);
    }
    return direct(origin + path, { method, headers, body, redirect: 'manual' });
  }
  async function api(path, body, method, status = 200) {
    const res = await request(path, body, method);
    const result = await res.json();
    assert.equal(res.status, status, path + ' ' + (result.error || res.status));
    return result;
  }
  async function binary(path) {
    const res = await request(path);
    assert.equal(res.status, 200, path);
    return Buffer.from(await res.arrayBuffer());
  }
  const readJob = async id => (await api(endpoint + '/jobs/' + id)).job;
  const library = () => api('/api/library');
  const activate = async ({ id, result }) => {
    const { account } = await api(endpoint + '/activate', { id });
    assert.equal(account, result.account);
    assert.equal((await readJob(id)).status, 'activated');
    return account;
  };
  async function finish(id, expected = 'done', read = readJob) {
    for (let i = 0; i < 300; i++) {
      const job = await read(id);
      assert.ok(job, '无法获取任务 ' + id);
      assert.equal(job.id, id);
      if (job.status !== 'running') {
        assert.equal(job.status, expected, JSON.stringify(job));
        return job;
      }
      await delay(20);
    }
    assert.fail('模拟任务未按时结束');
  }
  async function start(body = { input }, expected) {
    const { job } = await api(endpoint, body, 'POST', 202);
    return finish(job.id, expected);
  }
  return { api, binary, readJob, library, activate, finish, start, restart,
    collectBrand, analyzeBrand, posts, codex };
}

function verify(job) {
  const { account, name, url: canonical, notes, images, colors } = job.result;
  assert.equal(account, 'xhs-' + url.split('/').pop());
  assert.deepEqual([name, canonical, notes, images, colors], ['新鲜果园', url, 2, 3, profile.colors]);
}

async function verifyGallery(client, account) {
  const { posts, brands, benchmarks } = await client.library();
  assert.deepEqual(benchmarks, []);
  const own = posts.filter(row => row.account === account);
  const brand = brands.find(row => row.account === account);
  assert.equal(brand.name, '新鲜果园');
  assert.deepEqual(brand.colors, profile.colors);
  assert.equal(own.length, client.posts.length);
  for (const row of client.posts) {
    const post = own.find(p => p.title === row.title);
    assert.equal(post.caption, row.caption);
    assert.equal(post.images.length, row.images.length);
    for (const [i, pic] of post.images.entries()) {
      assert.equal(pic.account, account);
      assert.deepEqual(await client.binary(pic.url), row.images[i]);
      assert.ok((await client.binary(pic.thumb)).length);
    }
  }
  const skills = await client.api('/api/skills/' + account);
  assert.equal(skills.copy.titleCount, 2);
  assert.equal(skills.copy.bodyCount, 2);
  assert.equal(skills.image.imageCount, 3);
  assert.equal(skills.image.annotatedCount, 3);
  assert.equal(skills.copy.historyCount, 2);
}

test('采集并分析后按任务预览，确认启用前不写入图库，重复启用不新增账号', async t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('不应访问外网'));
  const c = await workbench(t);
  const first = await c.start();
  verify(first);
  assert.equal(c.collectBrand.mock.calls[0].arguments[0].url, short);
  assert.equal(c.analyzeBrand.mock.callCount(), 1);
  assert.deepEqual(c.analyzeBrand.mock.calls[0].arguments[0].posts, c.posts);
  assert.equal(await c.readJob('unrelated'), null);
  await c.api(endpoint + '/activate', { id: 'unrelated' }, 'POST', 409);
  const before = await c.library();
  assert.ok(!before.brands.some(b => b.account === first.result.account));
  assert.ok(!before.posts.some(p => p.account === first.result.account));
  const account = await c.activate(first);
  await c.activate(first);
  assert.equal((await c.library()).brands.filter(b => b.account === account).length, 1);
  await verifyGallery(c, account);
  await c.restart();
  await verifyGallery(c, account);
});

test('重复提交同一主页会重新采集和分析，确认更新后才替换品牌及图文', async t => {
  const c = await workbench(t);
  const first = await c.start();
  const account = await c.activate(first);
  await c.restart();
  const posts = [{ ...c.posts[1], title: '雨过天晴', caption: '阳光照进了果园。' }];
  const colors = ['#3192CD', '#FAC448'];
  c.collectBrand.mock.mockImplementationOnce(async () => ({ name: '阳光果园', url, posts }));
  c.analyzeBrand.mock.mockImplementationOnce(async () => ({ ...profile, colors }));
  const next = await c.start();
  assert.notEqual(next.id, first.id);
  assert.equal(c.collectBrand.mock.callCount(), 2);
  assert.equal(c.analyzeBrand.mock.callCount(), 2);
  assert.deepEqual(c.analyzeBrand.mock.calls[1].arguments[0].posts, posts);
  assert.equal(next.result.name, '阳光果园');
  assert.deepEqual([next.result.notes, next.result.images, next.result.colors], [1, 1, colors]);
  await verifyGallery(c, account);
  assert.equal(await c.activate(next), account);
  await c.restart();
  const library = await c.library();
  const brands = library.brands.filter(b => b.account === account);
  assert.equal(brands.length, 1);
  assert.equal(brands[0].name, '阳光果园');
  assert.deepEqual(brands[0].colors, colors);
  const updated = library.posts.filter(p => p.account === account);
  assert.equal(updated.length, 1);
  assert.equal(updated[0].title, posts[0].title);
  assert.equal(updated[0].caption, posts[0].caption);
  assert.deepEqual(await c.binary(updated[0].images[0].url), posts[0].images[0]);
});

test('已启用品牌的采集或分析失败时不返回上次结果，原图文和品牌规则保持不变', async t => {
  const c = await workbench(t);
  const account = await c.activate(await c.start());
  c.collectBrand.mock.mockImplementationOnce(async () => { throw new StudioError('当前网络不可用'); });
  const offline = await c.start({ input }, 'failed');
  assert.equal(offline.error, '当前网络不可用');
  assert.equal(offline.result, undefined);
  assert.equal(c.analyzeBrand.mock.callCount(), 1);
  await c.api(endpoint + '/activate', { id: offline.id }, 'POST', 409);
  await verifyGallery(c, account);

  c.collectBrand.mock.mockImplementationOnce(async () => ({
    name: '更新中的果园', url, posts: [{ ...c.posts[0], title: '尚未分析的标题' }],
  }));
  c.analyzeBrand.mock.mockImplementationOnce(async () => { throw new StudioError('分析中断'); });
  const failed = await c.start({ input }, 'failed');
  assert.equal(failed.error, '分析中断');
  assert.equal(failed.result, undefined);
  assert.equal(c.collectBrand.mock.callCount(), 3);
  assert.equal(c.analyzeBrand.mock.callCount(), 2);
  await c.api(endpoint + '/activate', { id: failed.id }, 'POST', 409);
  await c.restart();
  await verifyGallery(c, account);
});

test('输入必须包含一个小红书主页或短链，登录选项必须为布尔值', async t => {
  const c = await workbench(t);
  for (const body of [{}, { account: 'union' }, { input: null }, { input: '新鲜果园' },
    { input: url.slice(0, -1) }, { input: url + ' ' + short },
    { input: 'https://www.xiaohongshu.com/explore/610000000000000000000001' },
    { input: url.replace('.com/', '.com.example.net/') }, { input, login: 'true' }]) {
    await c.api(endpoint, body, 'POST', 400);
  }
  assert.equal(c.collectBrand.mock.callCount(), 0);
  assert.equal(c.analyzeBrand.mock.callCount(), 0);
});

test('识别转义口令与带参数的主页地址，登录后重试会重新打开主页', async t => {
  const c = await workbench(t);
  c.collectBrand.mock.mockImplementationOnce(async () => {
    throw Object.assign(new StudioError('请登录小红书'), { needsLogin: true });
  });
  const escaped = input.replace('https:', 'https\\:').replace('。', '/。');
  const failed = await c.start({ input: escaped }, 'failed');
  assert.equal(failed.needsLogin, true);
  assert.equal(failed.result, undefined);
  assert.equal(c.collectBrand.mock.calls[0].arguments[0].url, short);
  assert.equal(c.analyzeBrand.mock.callCount(), 0);
  verify(await c.start({ input: escaped, login: true }));
  assert.equal(c.collectBrand.mock.calls[1].arguments[0].login, true);
  verify(await c.start({ input: url + '/?source=shared' }));
  assert.equal(c.collectBrand.mock.calls[2].arguments[0].url, url);
  assert.equal(c.analyzeBrand.mock.callCount(), 2);
});

test('导入中拒绝并发导入、同步和创作，仅当前任务可停止，停止后可重新提交', async t => {
  const c = await workbench(t);
  const first = await c.start();
  const account = await c.activate(first);
  c.analyzeBrand.mock.mockImplementationOnce(async ({ signal }) => {
    if (!signal.aborted) await once(signal, 'abort');
    signal.throwIfAborted();
  });
  const { job } = await c.api(endpoint, { input }, 'POST', 202);
  for (let i = 0; i < 125 && c.analyzeBrand.mock.callCount() === 1; i++) await delay(20);
  assert.equal(c.analyzeBrand.mock.callCount(), 2);
  assert.equal(await c.readJob(first.id), null);
  await c.api(endpoint, { input }, 'POST', 409);
  await c.api('/api/benchmarks/sync', {}, 'POST', 409);
  await c.api('/api/copy', { account, prompt: '新品上架' }, 'POST', 409);
  assert.equal(c.codex.writeCopy.mock.callCount(), 0);
  await c.api(endpoint + '/stop', { id: first.id }, 'POST', 409);
  await c.api(endpoint + '/activate', { id: job.id }, 'POST', 409);
  await c.api(endpoint + '/stop', { id: job.id });
  const stopped = await c.finish(job.id, 'stopped');
  assert.equal(stopped.result, undefined);
  await c.api(endpoint + '/activate', { id: job.id }, 'POST', 409);
  await verifyGallery(c, account);
  verify(await c.start());
  assert.equal(c.collectBrand.mock.callCount(), 3);
  assert.equal(c.analyzeBrand.mock.callCount(), 3);
});

test('生图与配文按账号隔离，品牌更新后旧稿仍能打开原图和生成记录', async t => {
  const c = await workbench(t);
  const account = await c.activate(await c.start({ input: url }));
  const prompt = '果园里的鲜橙';
  const pic = (await c.library()).posts.find(row => row.account === account).images[0];
  await c.api('/api/copy', { account, prompt, imageIds: [pic.id] });
  assert.equal(c.codex.writeCopy.mock.calls[0].arguments[0].pictures.length, 1);
  const { guide } = c.codex.writeCopy.mock.calls[0].arguments[0];
  assert.ok(guide.includes(profile.copySkill));
  assert.ok(!guide.includes(profile.imageSkill));
  const { id } = await c.api('/api/generate', { account, prompt, provider: 'codex', ratio: '3:4',
    references: [{ id: pic.id, roles: ['构图'] }],
    layout: { x: 10, y: 10, title: '', subtitle: '', align: 'left', fontSize: 80 } }, 'POST', 202);
  const result = await c.finish(id, 'done', () => c.api('/api/generate/' + id));
  const generated = c.codex.generate.mock.calls[0].arguments[0];
  assert.equal(generated.references[0].id, pic.id);
  assert.ok(generated.imageGuide.includes(profile.imageSkill));
  assert.ok(generated.guide.includes(profile.copySkill));
  assert.doesNotMatch(generated.guide + generated.imageGuide, /网球|UNION/);
  await c.api('/api/copy', { account: 'hub', prompt: '活动报名' });
  assert.ok(!c.codex.writeCopy.mock.calls[1].arguments[0].guide.includes(profile.copySkill));
  const { project } = await c.api('/api/projects', { account, title: '果园草稿', ...copy,
    status: 'draft', pages: [{ ...result.record.slide, imageId: pic.id }] }, 'POST', 201);
  const items = [{ name: '果蔬配送', platform: '小红书', url: url.slice(0, -1) + '7' }];
  await c.api('/api/benchmarks', { items, account });
  c.collectBrand.mock.mockImplementationOnce(async () => ({ name: '新鲜果园', url, posts: c.posts.slice(1) }));
  assert.equal(await c.activate(await c.start({ input: url })), account);
  await c.restart();
  const updated = await c.library();
  assert.equal(updated.projects[0].id, project.id);
  assert.equal(updated.projects[0].pages[0].imageId, pic.id);
  assert.ok(!updated.posts.some(post => post.images.some(image => image.id === pic.id)));
  const old = updated.retiredImages.find(image => image.id === pic.id);
  assert.equal(old.url, pic.url);
  assert.ok(!updated.retiredImages.some(image => image.id === updated.posts[0].images[0].id));
  const current = await c.api('/api/skills/' + account);
  assert.equal(current.image.imageCount, 1);
  assert.equal(current.copy.historyCount, 1);
  assert.deepEqual(await c.binary(pic.url), c.posts[0].images[0]);
  assert.equal(updated.generations[0].id, result.record.id);
  assert.equal(updated.assets[0].id, result.asset.id);
  assert.equal(updated.benchmarks[0].account, account);
});
