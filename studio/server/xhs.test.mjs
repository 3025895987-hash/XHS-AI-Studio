import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import { studioRoot, StudioError } from './catalog.mjs';
import { profileURL, readPage } from './xhs-browser.mjs';

const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const profile = { name: '测试网球社', url: 'https://www.xiaohongshu.com/user/profile/600000000000000000000001' };
const imageUrl = (id, page) => 'https://sns-webpic-qc.xhscdn.com/' + id + '/' + page + '?temporary=fixture';
function note(n, pages = 1) {
  const noteId = n.toString(16).padStart(24, '0');
  if (!pages) return { noteId, video: true };
  return { noteId, video: false, title: '图文 ' + n, author: profile.name, caption: '本周训练安排 ' + n,
    images: Array.from({ length: pages }, (_, i) => imageUrl(noteId, i + 1)) };
}

test('只接受小红书主页或分享链接，不保留跟踪参数', () => {
  assert.equal(profileURL(profile.url + '?share=123'), profile.url);
  assert.equal(profileURL('https://xhslink.com/m/abc123'), 'https://xhslink.com/m/abc123');
  for (const url of [profile.url.replace('.com', '.com.example.org'), profile.url.replace('/user/profile/', '/explore/'),
    'file:///example', 'https://localhost/abc', 'https://xiaohongshu.com@127.0.0.1/']) {
    assert.throws(() => profileURL(url));
  }
});

test('从主页和笔记详情分别识别视频，按原始页序读取完整轮播，遇到验证暂停', t => {
  // Only supply the fields read from existing HTML. No browser or navigation.
  const { origin, pathname: path } = new URL(profile.url);
  const photo = note(1, 2), video = note(2, 0);
  const cards = [photo, video].map((item, index) => ({
    dataset: { index: String(index) },
    querySelector(selector) {
      if (selector === 'a.cover') return { origin, pathname: path + '/' + item.noteId };
      if (selector.includes('.play-icon')) return item.video ? {} : null;
    },
  }));
  const fields = { '.username': { innerText: profile.name }, '.fraction': { innerText: '1 / 2' } };
  const slides = photo.images.map((src, i) => ({ src, closest: () => ({ getAttribute: () => String(i) }) })).reverse();
  const details = {
    querySelector: selector => fields[selector],
    querySelectorAll: selector => selector.includes('.note-slider-img') ? slides : [],
  };
  const elements = { '.user-name': { innerText: profile.name } };
  globalThis.location = { origin, pathname: path };
  globalThis.document = {
    body: { innerText: '' },
    querySelector: selector => elements[selector],
    querySelectorAll: selector => selector === 'section.note-item' ? cards : [],
  };
  t.after(() => { delete globalThis.location; delete globalThis.document; });
  const feed = readPage({ path, action: 'feed' });
  assert.deepEqual(feed.list.map(c => [c.noteId, c.video]), [[photo.noteId, false], [video.noteId, true]]);
  assert.equal(readPage({ path, action: 'open', id: video.noteId }).video, true);
  elements['#noteContainer'] = details;
  location.pathname = '/explore/' + photo.noteId;
  const inspect = () => readPage({ path, action: 'detail', id: photo.noteId });
  assert.deepEqual(inspect().images, photo.images);
  fields['.fraction'].innerText = '1 / 3';
  assert.equal(inspect().wait, true);
  fields['video, .player-container video'] = {};
  assert.equal(inspect().video, true);
  document.body.innerText = '扫码登录';
  assert.equal(inspect().login, true);
  document.body.innerText = '安全验证';
  assert.equal(inspect().blocked, true);
});

// Only this test client can make requests, and only to its own loopback server.
async function setup(t, notes, download = async () => pixel, profiles = [profile]) {
  const direct = globalThis.fetch;
  const blocked = () => assert.fail('Unexpected network request or browser launch');
  t.mock.method(globalThis, 'fetch', blocked);
  for (const key of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'])
    t.mock.method(childProcess, key, blocked);
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const { createStudio } = await import('./index.mjs');
  const tmp = join(studioRoot, 'tmp');
  await mkdir(tmp, { recursive: true });
  const dataDir = await mkdtemp(join(tmp, 'xhs-'));
  const close = t.mock.fn(async () => {});
  const openXhs = t.mock.fn(async () => ({ notes, close }));
  const fetchXhsImage = t.mock.fn(download);
  const { app, db } = createStudio({ dataDir, openXhs, fetchXhsImage });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); db.close(); });
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function api(path, body, expected = 200) {
    const res = await direct(origin + '/api/benchmarks' + path, {
      headers: { origin, 'content-type': 'application/json' }, redirect: 'manual',
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
    });
    const result = await res.json();
    assert.equal(res.status, expected, path + ' ' + (result.error ?? res.status));
    return result;
  }
  const { benchmarks } = await api('', { items: profiles.map(p => ({ ...p, platform: '小红书' })) });
  const ids = profiles.map(p => benchmarks.find(b => b.url === p.url).id);
  const start = async (options = {}) => (await api('/sync', { ids, ...options }, 202)).job;
  const references = async () => (await api('/references')).assets;
  async function waitFor(id, ready = job => job.status !== 'running') {
    const until = Date.now() + 60_000;
    do {
      const { job } = await api('/sync');
      assert.equal(job.id, id);
      if (ready(job)) return job;
      assert.equal(job.status, 'running', JSON.stringify(job.rows));
      await delay(30);
    } while (Date.now() < until);
    assert.fail('同步任务超时');
  }
  return { api, start, waitFor, references, ids, dataDir, db, close, openXhs, fetchXhsImage };
}

test('按主页顺序跳过视频，最多 10 篇，重新同步不重复下载或继续抓第 11 篇', async t => {
  const feed = [note(1, 0), note(2, 3), note(3, 0), ...Array.from({ length: 10 }, (_, i) => note(i + 4))];
  const previous = [];
  const client = await setup(t, async function* (url, known) {
    assert.equal(url, profile.url);
    previous.push([...known].sort());
    for (const item of feed) yield known.has(item.noteId) ? { noteId: item.noteId, video: false } : item;
  });
  const expected = feed.filter(item => !item.video).slice(0, 10);
  let first;
  for (let i = 0; i < 2; i++) {
    const job = await client.waitFor((await client.start()).id);
    assert.equal(job.status, 'done');
    const [row] = job.rows;
    assert.equal(row.status, 'done', row.error);
    assert.deepEqual([row.id, row.notes, row.images, row.videos], [client.ids[0], 10, 12, 2]);
    assert.equal(client.fetchXhsImage.mock.callCount(), 12);
    const assets = await client.references();
    assert.equal(assets.length, 12);
    assert.doesNotMatch(JSON.stringify(assets), /temporary=fixture/);
    if (i) {
      assert.equal(row.added, 0);
      assert.deepEqual(assets, first);
    } else first = assets;
  }
  assert.deepEqual(previous, [[], expected.map(item => item.noteId).sort()]);
  for (const [i, item] of expected.entries()) {
    const pages = first.filter(a => a.xhs.noteId === item.noteId).sort((a, b) => a.xhs.page - b.xhs.page);
    assert.equal(pages.length, item.images.length);
    for (const [p, asset] of pages.entries()) {
      assert.equal(asset.kind, 'reference');
      assert.equal(asset.source, profile.url);
      const { title, caption, author, order, page, total } = asset.xhs;
      assert.deepEqual([title, caption, author, order, page, total],
        [item.title, item.caption, item.author, i + 1, p + 1, pages.length]);
    }
  }
});

test('一篇的中间页损坏时不留下残页，保留先前完整笔记并可重试', async t => {
  const one = note(1), two = note(2, 3);
  let corrupt = true;
  const client = await setup(t, async function* (_, known) {
    yield known.has(one.noteId) ? { noteId: one.noteId, video: false } : one;
    yield two;
  }, async url => corrupt && url === two.images[1] ? Buffer.from('invalid') : pixel);
  const failed = await client.waitFor((await client.start()).id);
  assert.equal(failed.rows[0].status, 'failed');
  const before = await client.references();
  assert.deepEqual(before.map(asset => asset.xhs.noteId), [one.noteId]);
  for (const dir of ['images', 'thumbs']) assert.equal((await readdir(join(client.dataDir, dir))).length, 1);
  corrupt = false;
  const retry = await client.waitFor((await client.start()).id);
  assert.equal(retry.rows[0].status, 'done', retry.rows[0].error);
  const after = await client.references();
  assert.equal(after.length, 4);
  assert.deepEqual(after.filter(asset => asset.xhs.noteId === one.noteId), before);
});

test('未登录时提示重新登录并暂停后续账号，外域图片不发起下载', async t => {
  let visits = 0;
  const client = await setup(t, async function* () {
    visits++;
    if (visits === 1) throw Object.assign(new StudioError('请登录'), { needsLogin: true });
    yield { ...note(1), images: ['https://images.xhscdn.com.example.org/photo.jpg'] };
  }, undefined, [profile, { name: '网球社二队', url: profile.url.slice(0, -1) + '2' }]);
  await client.api('/sync', { ids: [] }, 400);
  await client.api('/sync', { ids: ['unknown'] }, 404);
  assert.equal(client.openXhs.mock.callCount(), 0);
  const job = await client.waitFor((await client.start()).id);
  assert.equal(visits, 1);
  assert.equal(job.rows[0].needsLogin, true);
  assert.deepEqual(job.rows.map(row => row.status), ['failed', 'stopped']);
  const retry = await client.waitFor((await client.start({ ids: [client.ids[0]], login: true })).id);
  assert.equal(visits, 2);
  assert.equal(retry.rows[0].status, 'failed');
  assert.equal(client.fetchXhsImage.mock.callCount(), 0);
  assert.deepEqual(await client.references(), []);
});

test('停止操作取消正在下载的多图笔记，关闭采集会话并保留已完成的笔记', async t => {
  const one = note(1), two = note(2, 2);
  let downloading;
  const client = await setup(t, async function* () {
    yield one;
    yield two;
  }, async (url, signal) => {
    if (url === two.images[1]) {
      downloading = signal;
      if (!signal.aborted) await once(signal, 'abort');
      throw signal.reason;
    }
    return pixel;
  });
  const { id } = await client.start({ login: true });
  await client.waitFor(id, () => !!downloading);
  assert.equal(client.openXhs.mock.calls[0].arguments[0].login, true);
  await client.api('/sync', { ids: client.ids }, 409);
  await client.api('/sync/stop', { id: 'stale-task' }, 404);
  assert.equal(downloading.aborted, false);
  await client.api('/sync/stop', { id });
  const stopped = await client.waitFor(id);
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.rows[0].status, 'stopped');
  assert.equal(downloading.aborted, true);
  assert.equal(client.close.mock.callCount(), 1);
  assert.deepEqual((await client.references()).map(a => a.xhs.noteId), [one.noteId]);
});

test('分别同步两个账号，核对每篇图片的账号、顺序、原始字节和数量', async t => {
  const profiles = [profile, { name: '测试网球社二队', url: profile.url.slice(0, -1) + '2' }];
  const feeds = profiles.map(({ name }, i) => Array.from({ length: 15 }, (_, j) => ({
    ...note(i * 100 + j + 1, j % 4 === 0 ? 0 : i + 1 + j % 2), author: name,
  })));
  const files = new Map();
  let colorIndex = 0;
  const client = await setup(t, async function* (url) {
    yield* feeds[profiles.findIndex(p => p.url === url)];
  }, async url => {
    const background = { r: 3 * colorIndex++, g: 80, b: 120 };
    const data = await sharp({ create: { width: 4, height: 6, channels: 3, background } }).png().toBuffer();
    files.set(url, data);
    return data;
  }, profiles);
  const job = await client.waitFor((await client.start()).id);
  const assets = await client.references();
  const fileById = client.db.prepare('SELECT file FROM assets WHERE id = ?');
  let total = 0;
  for (const [i, feed] of feeds.entries()) {
    const row = job.rows.find(r => r.id === client.ids[i]);
    assert.equal(row.status, 'done', row.error);
    const notes = feed.filter(n => !n.video).slice(0, 10);
    const count = notes.reduce((sum, n) => sum + n.images.length, 0);
    total += count;
    assert.deepEqual([row.notes, row.images, row.videos], [10, count, 4]);
    const photos = assets.filter(asset => asset.source === profiles[i].url);
    assert.equal(photos.length, count);
    for (const [j, note] of notes.entries()) {
      const pages = photos.filter(a => a.xhs.noteId === note.noteId).sort((a, b) => a.xhs.page - b.xhs.page);
      assert.equal(pages.length, note.images.length);
      for (const [p, page] of pages.entries()) {
        const { author, order, page: number, total: length } = page.xhs;
        assert.deepEqual([author, order, number, length], [profiles[i].name, j + 1, p + 1, note.images.length]);
        const saved = join(client.dataDir, 'images', fileById.get(page.id).file);
        assert.deepEqual(await readFile(saved), files.get(note.images[p]));
      }
    }
  }
  assert.equal(assets.length, total);
  assert.equal(client.fetchXhsImage.mock.callCount(), total);
});
