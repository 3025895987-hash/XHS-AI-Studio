import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { analyzeBrand } from './brand-analysis.mjs';
import { StudioError } from './catalog.mjs';
import { createEditorialApi } from './openai-editorial.mjs';

const key = 'test-only-key';
const copy = { noteTitle:'周末的第一场双打', caption:'周末来体验双打。\n#网球' };
const poster = { title:'双打体验课', x:20, y:10, align:'left', fontSize:92, blocks:[] };
const brief = { prompt:'周末双打体验课招募', guide:'用一句话写明体验内容。', ratio:'4:3' };
const png = await sharp({ create:{ width:1200, height:1600, channels:3, background:'#113322' } })
  .withMetadata({ exif:{ IFD0:{ Copyright:'private' } } }).png().toBuffer();

function completed(text) {
  return Response.json({ status:'completed', output:[
    { type:'reasoning', summary:[] },
    { type:'message', role:'assistant', status:'completed', content:[{ type:'output_text', text }] },
  ] });
}

async function metadata(part) {
  assert.equal(part.type, 'input_image');
  assert.match(part.image_url, /^data:image\/jpeg;base64,/);
  const meta = await sharp(Buffer.from(part.image_url.split(',')[1], 'base64')).metadata();
  assert.equal(meta.exif, undefined);
  return [meta.width, meta.height];
}

test('排版请求使用画布裁切图，隔离未选排版的参考图、密钥和工程数据', async t => {
  const fetch = t.mock.fn(() => completed(JSON.stringify({ ...copy, poster })));
  const api = createEditorialApi({ getSettings:() => ({ key }), fetch });
  const result = await api.planPoster({ ...brief, draft:'private', references:[{ roles:['配色'], path:'private' }] }, png);
  assert.deepEqual(result, { copy, poster });
  assert.equal(fetch.mock.callCount(), 1);
  const [url, init] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'https://api.openai.com/v1/responses');
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'error');
  assert.equal(init.headers.Authorization, 'Bearer ' + key);
  assert.ok(init.signal instanceof AbortSignal);
  assert.doesNotMatch(init.body, /private|test-only-key/);
  const body = JSON.parse(init.body);
  assert.equal(body.model, 'gpt-5.4-mini');
  assert.equal(body.store, false);
  assert.equal(body.tools, undefined);
  assert.equal(body.text.format.type, 'json_object');
  const { content } = body.input[0];
  assert.equal(content.length, 2);
  assert.match(content[0].text, /poster/);
  assert.ok(content[0].text.includes(brief.prompt) && content[0].text.includes(brief.guide));
  assert.deepEqual(await metadata(content[1]), [1152,864]);
});

test('品牌拼版、选定的排版参考和改写配图均不发送路径，文本模型按本机配置切换', async t => {
  const profile = {
    industry:'网球', positioning:'球友活动', colors:['#113322'], visualStyle:'自然光', copyStyle:'轻松',
    imageSkill:'保留空白。', copySkill:'先交代活动。'
  };
  const fetch = t.mock.fn(() => completed(JSON.stringify(profile)));
  const settings = { key, model:'configured-model' };
  const api = createEditorialApi({ getSettings:() => settings, fetch });
  const source = { name:'球场', posts:[{ title:'练习日', caption:'双打', images:[png] }] };
  const analysis = await analyzeBrand(source, async ({ prompt, groups, signal }) => {
    const paths = groups.map(group => group.path);
    const raw = await api.analyze({ prompt, paths, signal });
    fetch.mock.mockImplementationOnce(() => completed(JSON.stringify({ ...copy, poster })));
    await api.planPoster({ ...brief, references:[{ path:paths[0], roles:['排版'] }] }, png);
    settings.model = 'different-model';
    fetch.mock.mockImplementationOnce(() => completed(JSON.stringify(copy)));
    assert.deepEqual(await api.writeCopy({ ...brief, pictures:groups }), copy);
    for (const [i, call] of fetch.mock.calls.entries()) {
      const { body } = call.arguments[1];
      assert.doesNotMatch(body, /sheet-1|analysis-|test-only-key/);
      const { input, model } = JSON.parse(body);
      assert.equal(model, i === 2 ? 'different-model' : 'configured-model');
      assert.equal(input[0].content.length, i === 1 ? 3 : 2);
      assert.deepEqual(await metadata(input[0].content.at(-1)), [704,704]);
    }
    return JSON.parse(raw);
  });
  assert.equal(fetch.mock.callCount(), 3);
  assert.deepEqual(analysis, profile);
});

test('未配置、无效配图或已停止时不发送请求，运行中停止不重发', async t => {
  const settings = {};
  const controller = new AbortController();
  const fetch = t.mock.fn((_url, init) => {
    controller.abort();
    init.signal.throwIfAborted();
  });
  const api = createEditorialApi({ getSettings:() => settings, fetch });
  await assert.rejects(api.writeCopy(brief), { status:503 });
  settings.key = key;
  await assert.rejects(api.planPoster(brief, Buffer.from('invalid')), { status:422 });
  assert.equal(fetch.mock.callCount(), 0);
  const task = { prompt:'分析', paths:[], signal:controller.signal };
  await assert.rejects(api.analyze(task), { name:'AbortError' });
  await assert.rejects(api.analyze(task), { name:'AbortError' });
  assert.equal(fetch.mock.callCount(), 1);
});

test('拒答、截断、无效 JSON、额度不足和限流分别处理，不泄露远端错误、不重发', async t => {
  const fail = (status, code) => () => Response.json({ error:{ code, message:'private' } }, { status });
  const fetch = t.mock.fn();
  const api = createEditorialApi({ getSettings:() => ({ key }), fetch });
  for (const [response, status] of [
    [fail(429,'credit_balance_exhausted'),402], [fail(429,'insufficient_quota'),402],
    [fail(429,'rate_limit_exceeded'),429], [fail(401),503], [fail(500),502],
    [() => Response.json({ status:'incomplete', output:[] }),502],
    [() => Response.json({ status:'completed', output:[{ type:'message', role:'assistant', status:'completed',
      content:[{ type:'refusal', refusal:'private' }] }] }),422],
    [() => completed('{"caption":"private"}'),502],
    [() => { throw new DOMException('private','TimeoutError'); },504],
    [() => { throw new Error('private ' + key); },502],
  ]) {
    const before = fetch.mock.callCount();
    fetch.mock.mockImplementationOnce(response);
    await assert.rejects(api.writeCopy(brief), error => {
      assert.ok(error instanceof StudioError);
      assert.equal(error.status, status);
      assert.doesNotMatch(error.message, /private|test-only-key/);
      return true;
    });
    assert.equal(fetch.mock.callCount(), before + 1);
  }
  fetch.mock.mockImplementationOnce(() => completed('invalid'));
  await assert.rejects(api.analyze({ prompt:'分析', paths:[] }), { status:502 });
  fetch.mock.mockImplementationOnce(() => completed(JSON.stringify(copy)));
  await assert.rejects(api.planPoster(brief, png), { status:502 });
});
