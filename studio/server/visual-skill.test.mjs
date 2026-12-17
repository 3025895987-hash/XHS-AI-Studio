import assert from 'node:assert/strict';
import test from 'node:test';
import { visualSkill } from './visual-skill.mjs';

const sample = (account, id, style, note) => ({
  id, account, title: '咖啡工坊体验课', caption: '旧正文',
  images: [{ id: id + '-1', account, name: '原始文件名', look: {
    style, note, brief: '混合栏目指引', layout: '单照叠字',
  } }],
});

test('只分析本账号的素材，忽略对标、品牌标志、视频、未定稿、异号和重复图片', () => {
  const own = sample('roast', 'a', '暖色静物', '横向光带掠过杯沿，价格99元。');
  const foreign = sample('books', 'b', '旅行画报', '另一账号的照片');
  const forbidden = { style: '不应采用', note: '不应采用' };
  own.images.push(
    { id: 'x', kind: 'reference', look: forbidden },
    { id: 'y', kind: 'logo', look: forbidden },
    { id: 'z', xhs: {}, look: forbidden },
    foreign.images[0],
    { ...own.images[0], look: forbidden },
  );
  const posts = [foreign, own, { ...sample('roast', 'c', '不应采用'), video: true },
    { ...sample('roast', 'd', '不应采用'), status: 'draft' }];
  const result = visualSkill({ account: 'roast', posts, prompt: '咖啡工坊' });
  assert.equal(result.imageCount, 1);
  assert.equal(result.postCount, 1);
  assert.equal(result.annotatedCount, 1);
  assert.deepEqual(result.examples, [{ id: 'a-1', postId: 'a', account: 'roast' }]);
  assert.match(result.profile, /暖色静物/);
  assert.match(result.guide, /光带掠过杯沿/);
  assert.doesNotMatch(JSON.stringify(result), /旅行画报|另一账号|不应采用|原始文件名|混合栏目|旧正文|价格|99元|网球|UNION/);
  assert.match(visualSkill({ account: 'books', posts }).profile, /旅行画报/);
});

test('支持新行业的定稿指标、无标注和空素材库，不借用其他账号的示例', () => {
  const posts = [sample('roast', 'a', '暖色静物'), { account: 'design', id: 'b', title: '灯具展', images: [
    { id: 'b-1', kind: 'upload', look: { phase: '单页', role: '标题位于上部右对齐',
      lumaP10_50_90: [15, 50, 120], sat: 20, swatches: [['#111111', 40]] } },
    { id: 'b-2', kind: 'generated', look: { lumaP10_50_90: [25, 70, 160], sat: 30, swatches: [['#EFEFEF', 60]] } },
    { id: 'b-3' },
  ] }];
  const result = visualSkill({ account: 'design', posts, prompt: '灯具展' });
  assert.equal(result.imageCount, 3);
  assert.equal(result.annotatedCount, 2);
  assert.match(result.profile, /20、60、140/);
  assert.match(result.profile, /25%/);
  assert.match(result.profile, /#111111、#EFEFEF/);
  assert.match(result.guide, /标题位于上部右对齐/);
  const empty = visualSkill({ account: 'bakery', posts, prompt: '咖啡工坊' });
  assert.equal(empty.imageCount, 0);
  assert.deepEqual(empty.examples, []);
  assert.equal(empty.guide, '');
  assert.doesNotMatch(empty.profile, /网球|UNION|暖色静物|#111111|undefined|NaN/);
});

test('动态观察按主题及逐页内容选取，排除手选图片、无关场景和未指定的节令', () => {
  const coffee = sample('roast', 'a', '暖色静物', '瓷杯居中');
  coffee.images.push({ id: 'a-2', look: { note: '可可粉与奶泡形成螺旋纹理' } });
  const posts = [coffee, { ...sample('roast', 'b', '节日布景', '红色彩灯'), title: '圣诞咖啡' }];
  const run = (prompt, references) => visualSkill({ account: 'roast', posts, prompt, references });
  const drink = run('奶泡咖啡');
  assert.equal(drink.profile, run('圣诞咖啡').profile);
  assert.equal(drink.examples.length, 1);
  assert.match(drink.guide, /奶泡/);
  assert.doesNotMatch(drink.guide, /红色彩灯|瓷杯/);
  assert.match(run('奶泡咖啡', [{ id: 'a-2' }]).guide, /瓷杯/);
  assert.match(run('圣诞咖啡').guide, /红色彩灯/);
  assert.equal(run('绿色建筑').guide, '');
});

test('同系列按完整标题优先匹配期数，旧文案和编号不进入生图提示', () => {
  const posts = [1, 2, 3, 4].map(n => ({ ...sample('roast', 's' + n, '手帐', '咖啡豆投下长影'),
    title: '咖啡工坊建设日记0' + n }));
  const result = visualSkill({ account: 'roast', posts, prompt: '咖啡工坊建设日记04' });
  assert.equal(result.examples[0].postId, 's4');
  assert.doesNotMatch(result.guide, /建设日记|04|旧正文/);
});

test('两家同类品牌的相同主题分别按各自画面统计，最多选三篇', () => {
  const profiles = [
    ['bakery', '自然光静物', '木板上的圆面包'],
    ['roast', '手写点注', '窗台前的咖啡杯'],
  ];
  const posts = profiles.flatMap(([account, style, cue]) => Array.from({length: 5}, (_, i) => {
    const card = sample(account, account + '-' + i, style, cue + '，价格99元');
    card.title = '早餐搭配';
    card.images[0].look.lumaP10_50_90 = [12, 128, 220];
    card.images.push({ id: card.id + '-2', look: { style: '整版摄影', note: '空间布置' } });
    return card;
  }));
  for (const [account, style, cue] of profiles) {
    const own = posts.filter(p => p.account === account);
    const result = visualSkill({ account, posts, prompt: '早餐搭配' });
    assert.equal(result.postCount, own.length);
    assert.equal(result.imageCount, 2 * own.length);
    assert.equal(result.annotatedCount, result.imageCount);
    assert.ok(result.profile.includes(style));
    assert.match(result.profile, /亮度/);
    assert.ok(result.guide.includes(cue));
    assert.doesNotMatch(result.guide, /价格|99元/);
    assert.equal(result.examples.length, 3);
    assert.equal(new Set(result.examples.map(e => e.postId)).size, 3);
    assert.ok(result.examples.every(e => own.some(p => p.id === e.postId && p.images.some(i => i.id === e.id))));
    assert.deepEqual(result, visualSkill({ account, posts: own, prompt: '早餐搭配' }));
  }
});
