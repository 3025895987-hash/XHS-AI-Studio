import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { studioRoot } from './catalog.mjs';
import { createImageApi } from './image-api.mjs';
import { createStudio } from './index.mjs';

const none = { source: 'none', fallback: false };
const external = { source: 'external', fallback: false };
const saved = { source: 'workspace', fallback: false };
const override = { source: 'workspace', fallback: true };
const token = prefix => prefix + randomUUID().replaceAll('-', '');

test('本机密钥管理与生图服务共享配置，不调用模型也不回显密钥', async t => {
  const direct = globalThis.fetch;
  const blocked = t.mock.fn(() => assert.fail('不应调用模型、Codex 或外网'));
  t.mock.method(globalThis, 'fetch', blocked);
  const tmp = join(studioRoot, 'tmp');
  await mkdir(tmp, { recursive: true });
  const directory = await mkdtemp(join(tmp, 'key-routes-'));
  const storage = provider => join(directory, 'data', 'keys', provider + '.bin');
  const original = token('sk-proj-'), legacy = token('sk-api-');
  const env = { OPENAI_API_KEY: original };
  const file = join(directory, '.env.minimax');
  const contents = 'MINIMAX_API_KEY=' + legacy + '\n';
  await writeFile(file, contents, { flag: 'wx' });
  const secrets = new Set([original, legacy]);
  const codex = { status: blocked, generate: blocked, writeCopy: blocked };
  let server, db, origin;
  function close() {
    if (!server) return;
    server.close();
    server.closeAllConnections();
    db.close();
    server = null;
  }
  t.after(close);
  async function start() {
    close();
    const imageApi = createImageApi({ directory, env, fetch: blocked });
    const studio = createStudio({ dataDir: join(directory, 'data'), codex, imageApi });
    db = studio.db;
    server = studio.app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
  }
  await start();
  async function request(path, method = 'GET', body, status = 200, from = origin, type = 'application/json') {
    if (typeof body?.key === 'string' && body.key.length > 8) secrets.add(body.key);
    const headers = from ? { origin: from } : {};
    if (body) headers['content-type'] = type;
    const response = await direct(origin + '/api/' + path, {
      method, body: JSON.stringify(body), headers, redirect: 'manual',
    });
    const text = await response.text();
    const wire = text + JSON.stringify([...response.headers]);
    for (const secret of secrets) assert.ok(!wire.includes(secret), '密钥出现在响应中');
    assert.equal(response.status, status, method + ' ' + path);
    if (status === 200) {
      assert.match(response.headers.get('cache-control'), /no-store/);
      return JSON.parse(text);
    }
  }
  const put = (provider, key, status) => request('keys/' + provider, 'PUT', { key }, status);
  const remove = (provider, status) => request('keys/' + provider, 'DELETE', {}, status);
  async function verify(expected) {
    assert.deepEqual(await request('keys'), expected);
    const flags = Object.entries(expected).map(([id, value]) => [id, value.source !== 'none' && !value.unavailable]);
    assert.deepEqual(await request('image-providers?mode=api'), Object.fromEntries(flags));
    assert.deepEqual(env, { OPENAI_API_KEY: original });
    assert.equal(await readFile(file, 'utf8'), contents);
    assert.equal(blocked.mock.callCount(), 0);
  }
  const initial = { openai: external, minimax: external, seedream: none };
  await verify(initial);
  await remove('openai', 409);
  await remove('minimax', 409);

  await t.test('写入和删除都要求同源 JSON 请求', async () => {
    for (const method of ['PUT', 'DELETE']) {
      const body = method === 'PUT' ? { key: token('sk-') } : {};
      for (const from of [null, 'null', 'https://other.example', origin.replace('127.0.0.1', 'localhost')])
        await request('keys/openai', method, body, 403, from);
      await request('keys/openai', method, body, 415, origin, 'text/plain');
    }
    await verify(initial);
  });

  await t.test('拒绝错误平台、错误格式、密钥混用和额外字段', async () => {
    for (const id of ['codex', 'unknown', 'constructor', '__proto__']) {
      await put(id, token('sk-'), 400);
      await remove(id, 400);
    }
    for (const key of [null, 42, [], '', 'sk-' + 'x'.repeat(16), 'sk-' + 'x'.repeat(510),
      token('other-'), token('sk-api-'), token('ark-'), token('sk-') + ' extra'])
      await put('openai', key, 400);
    for (const key of [token('sk-proj-'), token('ark-'), randomUUID()]) await put('minimax', key, 400);
    for (const key of [token('sk-proj-'), token('sk-api-'), token('other-')]) await put('seedream', key, 400);
    await request('keys/openai', 'PUT', { key: token('sk-'), provider: 'openai' }, 400);
    await request('keys/openai', 'DELETE', { force: true }, 400);
    env.MINIMAX_API_KEY = token('sk-');
    await put('openai', env.MINIMAX_API_KEY, 400);
    delete env.MINIMAX_API_KEY;
    await verify(initial);
  });

  await t.test('保存、替换和重启后仍可用，删除仅移除工作台保存的配置', async () => {
    const withKey = { ...initial, seedream: saved };
    assert.deepEqual(await put('seedream', token('ark-')), withKey);
    assert.deepEqual(await put('seedream', randomUUID()), withKey);
    const two = { ...withKey, openai: override };
    assert.deepEqual(await put('openai', 'sk-' + 'x'.repeat(17)), two);
    const previous = await readFile(storage('openai'));
    const replacement = token('sk-proj-');
    assert.deepEqual(await put('openai', replacement), two);
    const current = await readFile(storage('openai'));
    assert.ok(current.length && !current.equals(previous));
    if (process.platform === 'win32') {
      assert.ok(!current.includes(replacement) && !current.includes(Buffer.from(replacement, 'utf16le')));
    } else {
      assert.equal((await stat(storage('openai'))).mode & 0o777, 0o600);
    }
    const all = { ...two, minimax: override };
    assert.deepEqual(await put('minimax', 'x'.repeat(512)), all);
    assert.deepEqual(await put('minimax', token('sk-api-')), all);
    await put('seedream', token('sk-proj-'), 400);
    await verify(all);
    await start();
    await verify(all);
    assert.ok((await readFile(storage('openai'))).equals(current));
    assert.deepEqual(await remove('minimax'), two);
    // A damaged saved key must not silently switch billing to the external account.
    await writeFile(storage('openai'), 'invalid', { flag: 'r+' });
    await verify({ ...two, openai: { ...override, unavailable: true } });
    assert.deepEqual(await remove('openai'), withKey);
    assert.deepEqual(await remove('seedream'), initial);
    for (const id of Object.keys(all)) await assert.rejects(stat(storage(id)), { code: 'ENOENT' });
    await verify(initial);
    await start();
    await verify(initial);
  });
});
