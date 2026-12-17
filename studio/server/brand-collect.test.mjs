import assert from 'node:assert/strict';
import test from 'node:test';
import { collectBrand } from './brand-collect.mjs';
import { StudioError } from './catalog.mjs';

const url = 'https://www.xiaohongshu.com/user/profile/600000000000000000000001';
const short = 'https://xhslink.com/o/example';
const author = '测试农场';
const note = (n, pages = 1) => ({
  noteId: n.toString(16).padStart(24, '0'), video: !pages, title: '农场日记 ' + n, author,
  caption: '今天摘了几颗小番茄。\n#农场',
  images: Array.from({ length: pages }, (_, i) => 'https://cdn.xhscdn.com/' + n + '-' + i + '?temporary=secret'),
});

function fixtures(t, notes) {
  const close = t.mock.fn(async () => {});
  const controller = new AbortController();
  const progress = t.mock.fn();
  const openXhs = t.mock.fn(async () => ({ notes, close }));
  const fetchXhsImage = t.mock.fn(async raw => Buffer.from(new URL(raw).pathname));
  const run = options => collectBrand({ url, openXhs, fetchXhsImage, progress, signal: controller.signal, ...options });
  return { run, close, openXhs, fetchXhsImage, progress, controller };
}

test('品牌实时采集解析短链，逐次重读前 10 篇图文，跳过视频和重复卡片，不保存临时链接', async t => {
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    assert.equal(input, short);
    assert.equal(init.redirect, 'manual');
    return { status: 302, headers: { has: () => true, get: () => url + '?tracking=secret' } };
  });
  const client = fixtures(t, async function* (target, known) {
    assert.equal(target, url);
    assert.equal(known.size, 0);
    yield note(0, 0);
    yield note(1, 3);
    yield note(1);
    for (let n = 2; n <= 10; n++) yield note(n);
    assert.fail('不应访问第 11 篇');
  });
  for (let i = 1; i <= 2; i++) {
    const brand = await client.run({ url: short });
    assert.equal(brand.name, author);
    assert.equal(brand.url, url);
    assert.equal(brand.posts.length, 10);
    for (const [j, post] of brand.posts.entries()) {
      const { noteId, title, caption } = note(j + 1);
      assert.deepEqual(post, { noteId, title, caption,
        images: Array.from({ length: j === 0 ? 3 : 1 }, (_, k) => Buffer.from('/' + (j + 1) + '-' + k)) });
    }
    assert.doesNotMatch(JSON.stringify(brand), /secret/);
    assert.equal(client.fetchXhsImage.mock.callCount(), i * 12);
    assert.equal(client.close.mock.callCount(), i);
    const state = client.progress.mock.calls.at(-1).arguments[0];
    assert.deepEqual([state.notes, state.images], [10, 12]);
  }
});

test('短链离开小红书域名或使用非主页链接时，不启动采集会话', async t => {
  t.mock.method(globalThis, 'fetch', async () => ({
    status: 302, headers: { has: () => true, get: () => 'https://example.net/user/profile/' + 'a'.repeat(24) },
  }));
  const client = fixtures(t, async function* () {});
  await assert.rejects(client.run({ url: short }), /主页链接/);
  await assert.rejects(client.run({ url: 'file:///abc' }), /主页链接/);
  assert.equal(client.openXhs.mock.callCount(), 0);
});

test('少于 10 篇时按实际数量返回，空账号、异常图片、作者错位和登录异常不返回不完整的图文', async t => {
  const small = fixtures(t, async function* () { yield note(1); });
  assert.equal((await small.run()).posts.length, 1);
  const empty = fixtures(t, async function* () { yield note(1, 0); });
  await assert.rejects(empty.run(), /没有可供学习/);
  const unsafe = fixtures(t, async function* () {
    yield { ...note(1), images: [...note(1).images, 'https://a.xhscdn.com.example.org/test'] };
  });
  await assert.rejects(unsafe.run(), /图片地址/);
  assert.equal(unsafe.fetchXhsImage.mock.callCount(), 0);
  const mismatch = fixtures(t, async function* () { yield note(1); yield { ...note(2), author: '其他农场' }; });
  await assert.rejects(mismatch.run(), /作者与主页/);
  assert.equal(mismatch.fetchXhsImage.mock.callCount(), 1);
  const login = fixtures(t, async function* () { throw Object.assign(new StudioError('请登录'), { needsLogin: true }); });
  await assert.rejects(login.run({ login: true }), { needsLogin: true });
  assert.equal(login.openXhs.mock.calls[0].arguments[0].login, true);
  for (const client of [small, empty, unsafe, mismatch, login]) assert.equal(client.close.mock.callCount(), 1);
});

test('中断不产生不完整品牌或继续读取，错误信息不暴露原始图片链接', async t => {
  const client = fixtures(t, async function* () { yield note(1, 4); assert.fail('不应继续读取'); });
  await assert.rejects(client.run({ fetchXhsImage: async () => {
    client.controller.abort();
    return Buffer.from('image');
  } }), { name: 'AbortError' });
  assert.equal(client.close.mock.callCount(), 1);
  const failed = fixtures(t, async function* () { yield note(1); });
  await assert.rejects(failed.run({ fetchXhsImage: async src => { throw new Error(src); } }),
    err => err instanceof StudioError && !err.message.includes('secret'));
  assert.equal(failed.close.mock.callCount(), 1);
});
