import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import sharp from 'sharp';
import { analyzeBrand, validateAnalysis } from './brand-analysis.mjs';
import { accountSkills } from './account-skills.mjs';
import { generationTask } from './codex.mjs';

const profile = {
  industry:'生鲜', positioning:'应季果蔬与产地记录', colors:['#A05B27', '#FF8A22'],
  visualStyle:'近景自然光', copyStyle:'简短的第一人称叙事',
  imageSkill:'用侧光表现水珠和果皮的质感。', copySkill:'从入口时的口感起笔，收在清爽的余味。',
};

test('分析完整图组，标题和正文对应首尾页，拼版保序且不保留原图元数据', async () => {
  const images = [];
  for (let i=0; i<19; i++) {
    images.push(await sharp({create:{width:42,height:64,channels:3,background:{r:i*12,g:100,b:180}}})
      .withMetadata({exif:{IFD0:{Copyright:'test'}}}).png().toBuffer());
  }
  const posts = [
    {title:'今天的果篮', caption:'果皮上的水珠\n#夏日', images:images.slice(0,12)},
    {title:'好酸甜', caption:'很清爽，下一口还是它。', images:images.slice(12)},
  ];
  let tmp;
  const progress = [];
  const result = await analyzeBrand({name:'果园', posts, progress:stage => progress.push(stage)},
    async ({dir, groups, prompt}) => {
      tmp = dir;
      const data = JSON.parse(prompt.split('\n\n').find(line => line.startsWith('{"账号名"')));
      assert.equal(data.账号名, '果园');
      assert.equal(data.附件.length, groups.length);
      assert.equal(groups.length, 2);
      assert.deepEqual(data.笔记, [
        {篇:1, 标题:posts[0].title, 正文:posts[0].caption, 起始图号:1, 结束图号:12},
        {篇:2, 标题:posts[1].title, 正文:posts[1].caption, 起始图号:13, 结束图号:19},
      ]);
      let n = 0;
      for (const [i, {path}] of groups.entries()) {
        const meta = data.附件[i];
        assert.equal(meta.起始图号, n+1);
        const sheet = sharp(path);
        const {width, exif} = await sheet.metadata();
        assert.equal(exif, undefined);
        const span = width / meta.每行;
        for (let j = 0; n < meta.结束图号; j++, n++) {
          const left = (j % meta.每行 + .5) * span, top = (Math.floor(j/meta.每行) + .5) * span;
          const pixel = await sheet.clone().extract({left,top,width:1,height:1}).raw().toBuffer();
          assert.ok(Math.abs(pixel[0]-n*12) <= 4, '照片次序 ' + n);
        }
      }
      assert.equal(n, images.length);
      return {...profile, account:'hub', name:'伪造账号', extra:'不保留'};
    });
  assert.deepEqual(result, profile);
  assert.ok(progress.some(stage => stage.includes('19/19')));
  assert.equal(existsSync(tmp),false);
});

test('模型输出必须包含有效定位、风格、创作建议与色板', () => {
  for (const key of Object.keys(profile)) {
    assert.throws(() => validateAnalysis({...profile, [key]:null}), /品牌分析/);
  }
  for (const bad of [{colors:['ff00ff']}, {industry:'a'.repeat(121)}, {imageSkill:' '},
    {imageSkill:'file:///private'}, {copySkill:'https://example.org'}, {copyStyle:'x\0y'}]) {
    assert.throws(() => validateAnalysis({...profile, ...bad}), /品牌分析/);
  }
  assert.deepEqual(validateAnalysis({...profile,colors:['#ffeeaa','#FFEEAA']}).colors,['#FFEEAA']);
});

test('停止和失败的分析不返回半成品，清理专用图片', async () => {
  const bytes = await sharp({create:{width:40,height:48,channels:3,background:'#FF0000'}}).png().toBuffer();
  const controller = new AbortController();
  const source = {name:'果园', posts:[{title:'夏天',caption:'一口甜',images:[bytes]}], signal:controller.signal};
  let tmp;
  await assert.rejects(analyzeBrand(source, async ({dir}) => {tmp=dir;throw new Error('暂时中断')}), /暂时中断/);
  assert.equal(existsSync(tmp), false);
  await assert.rejects(analyzeBrand(source, async ({dir}) => {tmp=dir; controller.abort(); return profile}), {name:'AbortError'});
  assert.equal(existsSync(tmp), false);
  await assert.rejects(analyzeBrand(source, () => assert.fail('不应发起请求')), {name:'AbortError'});
});

test('导入品牌按通道使用学习结果，历史联动与别的账号不进入新主题', () => {
  const account = 'xhs-0123456789abcdef01234567';
  const brand = {...profile, account, imported:true, name:'果园'};
  const posts = [
    {account, id:'a', title:'礼盒送给网球健儿', caption:'上周的友谊赛\n#网球', images:[{id:'a1'}]},
    {account, id:'b', title:'酸甜蜜桔', caption:'一颗桔子。', images:[{id:'b1'},{id:'b2'}]},
    {account:'hub', id:'c', title:'场馆参观', caption:'别的账号', images:[{id:'c1'}]},
  ];
  const prompt = '春天的草莓';
  const result = accountSkills({brand, posts, prompt});
  assert.equal(result.skills.image.imageCount, 3);
  assert.equal(result.skills.copy.bodyCount, 2);
  assert.equal(result.skills.image.name, account+'-image');
  assert.equal(result.skills.copy.name, account+'-copy');
  assert.ok(result.imageGuide.includes(profile.imageSkill));
  assert.ok(result.guide.includes(profile.copySkill));
  assert.ok(result.guide.includes(profile.positioning));
  assert.ok(result.imageGuide.includes(profile.positioning));
  assert.ok(!result.guide.includes(profile.imageSkill));
  assert.ok(!result.imageGuide.includes(profile.copySkill));
  assert.equal(accountSkills({brand, posts, prompt, copyOnly:true}).guide, result.guide);
  assert.deepEqual(accountSkills({brand, posts, prompt:'年货礼盒'}).skills.copy.examples, []);
  assert.deepEqual(accountSkills({brand, posts, prompt:'友谊赛礼盒'}).skills.copy.examples, ['a']);
  const promptText = generationTask({account,brand,prompt,references:[],...result},[]);
  assert.doesNotMatch(promptText,/联动礼盒|网球|场馆参观|别的账号|UNION/);
  const tennis = accountSkills({brand:{account:'union'},posts,prompt});
  assert.doesNotMatch(tennis.imageGuide + tennis.guide,/水果|果园|入口时|果皮/);
});
