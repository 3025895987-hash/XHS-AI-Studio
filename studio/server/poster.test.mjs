import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { readPsd } from 'ag-psd';
import { generationTask, parseDraft } from './codex.mjs';
import { composePoster, checkContrast } from './poster.mjs';
import { renderExport } from './export.mjs';

const input = {
  account:'union', ratio:'3:4', mode:'poster', references:[],
  prompt:'春节活动海报，同时介绍训练营和团赛。',
};
const copy = {noteTitle:'春节网球大战，和搭子过两招！', caption:'和搭子上场。\n\n#网球'};
const plan = {title:'周末双打', subtitle:'搭档集合', x:8, y:12, align:'left', color:'#fff1ce', fontSize:90,
  blocks:[{label:'活动项目', text:'双打体验课', fontSize:50, x:8, y:62, align:'left', color:'#ffca78'}]};
const sample = {...input, references:[], prompt:'周末双打体验课'};

test('图文任务同时要求画面文字、逐区排版和笔记，独立解析配文与图层', () => {
  const task = generationTask(input, []);
  assert.match(task, /完整初稿/);
  assert.match(task, /noteTitle.+caption.+poster/);
  assert.doesNotMatch(generationTask({...input,mode:'background'},[]), /"blocks"/);
  assert.deepEqual(parseDraft(JSON.stringify({...copy,poster:plan})), {copy,poster:plan});
  assert.deepEqual(parseDraft(JSON.stringify({poster:plan})), {copy:null,poster:plan});
  assert.equal(composePoster({...sample,mode:'background'},plan), null);
});

test('未收到有效排版则只保留底图，活动信息仅来自本次返回的图层', () => {
  for (const response of [undefined, {}, {title:''}, {title:'file:///path'}]) {
    assert.equal(composePoster(input, response), null);
  }
  const brief = {title:'春节网球大战', blocks:[{text:'团赛', label:'活动'}]};
  const result = composePoster(input, brief);
  assert.equal(result.title, brief.title);
  assert.equal(result.subtitle, '');
  assert.deepEqual(result.blocks.map(b => b.text), ['团赛']);
  const other = { ...input, account:'coffee', references:[{id:'reference',roles:['排版']}] };
  assert.deepEqual(composePoster(other, brief), result);
});

test('五种画幅均限制坐标、换行和色值，只采用安全的文字属性，避开已占区域', () => {
  for (const ratio of ['3:4','2:3','9:16','1:1','4:3']) {
    const p = composePoster({...sample,ratio},{
      title:'和搭档一起站上周末的球场', fontSize:240, x:-4, y:0, align:'other', color:'url(foo)',
      blocks:[null, {text:'file://local'}, {text:'双打体验课',x:0, y:1, fontSize:95, path:'foo'}],
    });
    assert.ok(p.x > 3 && p.y >= 3 && p.fontSize <= 160);
    assert.match(p.title,/\n/);
    assert.equal(p.color,'#ffffff');
    assert.equal(p.blocks.length,1);
    assert.ok(p.blocks[0].y > p.y);
    assert.doesNotMatch(JSON.stringify(p),/foo|file:|path/);
  }
});

test('不同明暗的底图上自动校正低对比度字色，PSD 的各个可编辑文字层和 PNG 一致', async () => {
  for(const background of ['#ffffff','#000000']) {
    const buffer = await sharp({create:{width:96,height:128,channels:3,background}}).png().toBuffer();
    const p = composePoster(sample,{...plan,color:background});
    await checkContrast(p,buffer,sample.ratio);
    assert.notEqual(p.color,background);
    const page={imageId:'source',ratio:sample.ratio,brand:'',logoId:'',...p};
    const options={project:{pages:[page]},resolveImage:()=>buffer};
    const psd=readPsd(await renderExport({...options,format:'psd'}),{useImageData:true,useRawThumbnail:true});
    const layers=psd.children.filter(l=>l.text);
    assert.deepEqual(layers.map(l=>l.text.text),[plan.title,plan.subtitle,plan.blocks[0].text]);
    assert.equal(layers.at(-1).name,'活动项目');
    assert.equal(layers.at(-1).text.style.fontSize,50);
    const png=await renderExport({...options,format:'png'});
    const pixels=await sharp(png).ensureAlpha().raw().toBuffer();
    assert.ok(pixels.equals(Buffer.from(psd.imageData.data)));
  }
});
