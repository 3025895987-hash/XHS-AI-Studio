import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { studioRoot } from './catalog.mjs';
import { prepareImages, commandArgs, generationTask, clientEnv, readResult, parseCopy } from './codex.mjs';

async function isolated() {
  const base = join(studioRoot,'tmp');
  await mkdir(base,{recursive:true});
  return mkdtemp(join(base,'check-input-'));
}

test('personal login only, no shell, secrets, project variables or prompt on command line', () => {
  const env=clientEnv({USERPROFILE:'fake',OPENAI_API_KEY:'x',MINIMAX_API_KEY:'y',CODEX_API_KEY:'z',
    CODEX_ACCESS_TOKEN:'x',OPENAI_BASE_URL:'x',CODEX_THREAD_ID:'prior',NODE_OPTIONS:'-r x'});
  assert.deepEqual(Object.keys(env).sort(),['CODEX_HOME','USERPROFILE']);
  const args=commandArgs([{path:'ref.jpg'}]);
  assert.ok(args.includes('read-only') && args.includes('--ignore-user-config'));
  assert.equal(args[args.indexOf('shell_tool')-1],'--disable');
  assert.deepEqual(args.slice(-3),['--image','ref.jpg','-']);
  const writing = commandArgs([{path:'page-1.jpg'}], true);
  assert.equal(writing[writing.indexOf('image_generation') - 1], '--disable');
  assert.deepEqual(writing.slice(-3), ['--image','page-1.jpg','-']);
});

test('image jobs request one separate note and accept only valid text fields', () => {
  const task = generationTask({account:'hub', prompt:'双打', guide:'本次配文写法', references:[]}, []);
  assert.match(task, /本次配文写法/);
  assert.match(task, /noteTitle.+caption/);
  const copy = { noteTitle:'和你一起守住这半场', caption:'往前一步。\n\n#网球双打 🎾' };
  const encoded = JSON.stringify({ ...copy, path: 'not a file source' });
  assert.deepEqual(parseCopy(encoded), copy);
  assert.deepEqual(parseCopy('```json\n' + encoded + '\n```'), copy);
  for (const bad of [null, 'ok', '{"caption":"缺标题"}', {noteTitle:'a',caption:'  '},
    {...copy, noteTitle:'a\nb'}, {...copy, caption:'generated_images/id/output.png'},
    {...copy, caption:'a'.repeat(20001)}, {...copy, noteTitle:'a'.repeat(501)}]) {
    assert.equal(parseCopy(typeof bad === 'object' ? JSON.stringify(bad) : bad), null);
  }
});

test('1–9 visual references preserve order and instructions across up to five attachments', async () => {
  const root=await isolated();
  const refs=[];
  for(let i=0;i<9;i++) {
    const path=join(root,'input-'+i+'.png');
    await sharp({create:{width:170,height:224,channels:3,background:{r:25*i,g:120,b:47}}})
      .withMetadata({exif:{IFD0:{Copyright:'private'}}}).png().toFile(path);
    refs.push({path,instruction:'视觉要求'+i});
  }
  for(let n=0;n<=9;n++) {
    const dir=await mkdtemp(join(root,'run-'));
    const references=refs.slice(0,n);
    const groups=await prepareImages(references,dir);
    assert.equal(groups.length,Math.min(5,n));
    const brief=generationTask({prompt:'全部保留',ratio:'3:4',references},groups);
    assert.ok(brief.includes('全部保留'));
    let index=0;
    for(const group of groups) {
      const img=sharp(group.path);
      const meta=await img.metadata();
      assert.equal(meta.exif,undefined);
      const ids=[...group.mapping.matchAll(/图(\d+)/g)].map(match=>Number(match[1]));
      assert.equal(meta.width,ids.length===2 ? 358 : 170);
      for(const [i,id] of ids.entries()) {
        assert.equal(id,index+1);
        assert.ok(brief.includes(refs[index].instruction));
        const pixel=await img.clone().extract({left:i*188+22,top:10,width:1,height:1}).raw().toBuffer();
        assert.ok(Math.abs(pixel[0]-index*25)<4);
        index++;
      }
    }
    assert.equal(index,n);
  }
  await assert.rejects(prepareImages([...refs,refs[0]],root), /最多 9/);
});

test('only this Codex thread can supply a newly rendered PNG',async()=>{
  const root=await isolated(), thread=randomUUID(), started=Date.now();
  const dir=join(root,'generated_images',thread);
  await mkdir(dir,{recursive:true});
  const png=await sharp({create:{width:256,height:340,channels:3,background:'#124637'}}).png().toBuffer();
  await writeFile(join(dir,'ig_one.png'),png);
  assert.deepEqual(await readResult(root,thread,started,root,'missing'),png);
  await assert.rejects(readResult(root,randomUUID(),started,root,'missing'),/missing/);
  await assert.rejects(readResult(root,'../'+thread,started,root,'missing'),/missing/);
  await assert.rejects(readResult(root,thread,Date.now()+10000,root,'missing'),/本次图片文件无效/);
});
