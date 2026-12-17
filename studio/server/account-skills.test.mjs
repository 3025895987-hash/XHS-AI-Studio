import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { studioRoot } from './catalog.mjs';
import { createStudio } from './index.mjs';
import { generationTask } from './codex.mjs';
import { composePoster } from './poster.mjs';
import { accountSkills } from './account-skills.mjs';

const buffer = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const topic = '周末双打体验课招募';
const coffee = { account:'coffee', name:'小巷咖啡', industry:'咖啡烘焙', colors:['#603324'] };
const layout = { title:'', subtitle:'', x:6, y:64, fontSize:84, align:'left' };
const slide = { ratio:'3:4', ...layout, shade:0, zoom:1, offsetX:50, offsetY:50, brand:'', color:'#ffffff', logoId:'' };

test('per-account isolation is invariant to other profiles, drafts and benchmarks', () => {
  const own = [{id:'c1',account:'coffee',title:'一杯拿铁的早晨',caption:'清晨出炉。\n\n#早安',
    images:[{id:'c1-1',look:{layout:'整版摄影',note:'窗边暖光中的咖啡杯'}}]}];
  const compile = posts => accountSkills({brand:coffee,posts,prompt:'一杯拿铁'});
  const mixed = [...own, ...['union','hub'].map(account => ({...own[0],id:account,account,title:'一杯拿铁，异号资料'})),
    {...own[0],id:'c2',title:'一杯拿铁，内部草稿',status:'draft'},
    {...own[0],id:'c3',title:'一杯拿铁，同行资料',xhs:{}}];
  assert.deepEqual(compile(mixed),compile(own));
  assert.match(compile(own).imageGuide,/窗边暖光/);
  assert.match(compile(own).guide,/一杯拿铁的早晨/);
  assert.doesNotMatch(compile(own).guide,/清晨出炉/);
});

test('automatic image and copy routing, empty new industry and live finalization', async t => {
  const tmp = join(studioRoot, 'tmp');
  await mkdir(tmp, {recursive:true});
  const dataDir = await mkdtemp(join(tmp, 'skill-test-'));
  await writeFile(join(dataDir, 'accounts.json'), JSON.stringify([coffee]));
  const images = [], notes = [];
  const copy = { noteTitle:'试写标题', caption:'试写正文' };
  const {app,db} = createStudio({dataDir, codex:{
    async generate(input) { images.push(input); return {buffer, copy}; },
    async writeCopy(input) { notes.push(input); return copy; },
  }});
  const server = app.listen(0, '127.0.0.1');
  t.after(() => {server.close();server.closeAllConnections();db.close()});
  await once(server, 'listening');
  const root = 'http://127.0.0.1:' + server.address().port + '/api/';
  async function api(path, body, status = 200, method = body ? 'POST' : 'GET') {
    const response = await fetch(root + path, { method, headers:{'Content-Type':'application/json'},
      body:JSON.stringify(body), redirect:'manual' });
    const result = await response.json();
    assert.equal(response.status, status, path + ' ' + (result.error ?? ''));
    return result;
  }
  async function generate(account, prompt, mode = 'poster') {
    const {id} = await api('generate', { account,prompt,mode,provider:'codex',ratio:'3:4',layout,
      brand:{name:'伪造'}, imageGuide:'客户伪造规则', guide:'客户伪造规则', skills:{image:'hub-image'} }, 202);
    for (let i = 0; i < 200; i++) {
      const job = await api('generate/' + id);
      if (job.status === 'running') { await delay(15); continue; }
      assert.equal(job.status,'done',job.error);
      assert.deepEqual(job.asset.generation.skills, {image:account+'-image',copy:account+'-copy'});
      const input = images.at(-1);
      const task = generationTask(input,[]);
      assert.ok(task.includes(input.imageGuide) && task.includes(input.guide));
      assert.doesNotMatch(task,/伪造/);
      assert.deepEqual(input.references,[]);
      return {job,input,task};
    }
    assert.fail('no mocked generation result');
  }
  const library = await api('library');
  await api('skills/missing',undefined,400);
  for (const account of ['union','hub','union']) {
    const {input} = await generate(account,topic);
    const summary = await api('skills/'+account+'?topic='+encodeURIComponent(topic));
    assert.deepEqual(input.skills,summary);
    const posts = library.posts.filter(p => p.account === account);
    assert.equal(summary.copy.titleCount,posts.length);
    assert.equal(summary.image.imageCount,posts.flatMap(p=>p.images).length);
    for (const ref of summary.image.examples) {
      assert.ok(posts.some(p=>p.id===ref.postId && p.images.some(pic=>pic.id===ref.id)));
    }
    assert.ok(summary.copy.examples.every(id => posts.some(p=>p.id===id)));
    assert.match(input.imageGuide,account === 'hub' ? /UNION HUB 张家港 · 画面/ : /UNION 优尼恩 · 画面/);
    assert.doesNotMatch(input.imageGuide,account === 'hub' ? /UNION 优尼恩 · 画面/ : /UNION HUB 张家港 · 画面/);
    await api('copy',{account,prompt:topic});
    assert.deepEqual(notes.at(-1).skills,{copy:summary.copy});
    assert.equal(notes.at(-1).guide,input.guide);
    assert.equal(notes.at(-1).imageGuide,undefined);
  }
  const before = await api('skills/coffee');
  assert.equal(before.image.imageCount,0);
  assert.equal(before.copy.titleCount,0);
  const prompt = '本周咖啡拉花体验课招募';
  const {task,job,input} = await generate('coffee',prompt);
  assert.match(task,/咖啡烘焙/);
  assert.doesNotMatch(task,/网球|球场|场线|球拍|UNION|优尼恩|张家港|球友/);
  assert.equal(composePoster(input, null), null);
  const {project} = await api('projects',{title:'未公开文件名',account:'coffee',noteTitle:'咖啡拉花，杯沿见',
    status:'draft',caption:'拿铁的一天。\n\n#拉花',pages:[{...slide,imageId:job.asset.id,title:'拉花课'}]},201);
  assert.deepEqual(await api('skills/coffee'),before);
  const final = (await api('projects/'+project.id,{...project,status:'ready'},200,'PUT')).project;
  const after = await api('skills/coffee');
  assert.equal(after.image.imageCount,1);
  assert.equal(after.image.annotatedCount,1);
  assert.equal(after.copy.titleCount,1);
  assert.equal(after.copy.bodyCount,1);
  const brand = library.brands.find(b=>b.account==='coffee');
  await api('brands/coffee',{...brand,copySamples:'咖啡只喝一小口',rules:'浅色釉面'},200,'PUT');
  const second = await generate('coffee',prompt,'background');
  assert.match(second.input.guide,/咖啡拉花，杯沿见/);
  assert.match(second.input.guide,/咖啡只喝一小口/);
  assert.match(second.input.imageGuide,/亮度/);
  assert.match(second.task,/浅色釉面/);
  assert.doesNotMatch(second.task,/网球|球场|UNION|拿铁的一天|未公开文件名/);
  await api('copy',{account:'coffee',prompt});
  assert.equal(notes.at(-1).guide,second.input.guide);
  await api('projects/'+project.id,{...final,status:'draft'},200,'PUT');
  assert.equal((await api('skills/coffee')).image.imageCount,0);
  assert.equal((await api('skills/coffee')).copy.bodyCount,0);
  assert.doesNotMatch((await generate('hub',topic)).task,/咖啡只喝一小口|浅色釉面|咖啡拉花/);
});
