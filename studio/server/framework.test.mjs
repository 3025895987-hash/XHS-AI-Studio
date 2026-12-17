import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBrief } from './framework.mjs';

const references = [
  { instruction: '排版：标题置于左下', look: { layout: '单照叠字' } },
  { instruction: '构图：透过球网看球员', look: { layout: '整版摄影' } },
  { instruction: '人物、配色：两位搭档轻碰球拍，沿用墨绿和白色' },
];
const sample = {
  prompt: '周末双打体验课，傍晚的室外球场。',
  ratio: '3:4',
  layout: { x: 6, y: 64, fontSize: 86, align: 'left', title: '周末双打体验课' },
  account: 'hub', brand: { colors: ['#154630', '#ffffff'], rules: '使用自然光' },
  references,
};
const data = brief => JSON.parse(brief.split('\n').find(line => line.startsWith('{')));

test('HUB applies its own image skill and honors explicit scene directions', () => {
  const brief = buildBrief(sample);
  assert.match(brief, /UNION HUB 张家港 · 画面/);
  assert.doesNotMatch(brief, /网球体验官|UNION 优尼恩/);
  assert.match(brief, /3:4 无字底图/);
  assert.match(brief, /距左 6% 处向右展开，距顶约 64% 至 72%/);
  assert.match(brief, /只执行一次生图/);
  assert.doesNotMatch(brief, /夜场帘幕|夏令营|训练营|湖蟹营/);
  const parsed = data(brief);
  assert.equal(parsed.总提示词, sample.prompt);
  assert.equal(parsed.品牌, 'UNION HUB 张家港');
  assert.equal(parsed.品牌要求, sample.brand.rules);
  assert.deepEqual(parsed.品牌色, sample.brand.colors);
  assert.deepEqual(parsed.参考图, references.map((ref, i) => ({ 图号: '图' + (i + 1), 用途: ref.instruction })));
});

test('manual numbers, reordering and a long multiline prompt survive without passing extra metadata', () => {
  const refs = Array.from({ length: 9 }, (_, n) => ({
    path: 'privatePath', id: 'privateID', instruction: '用途' + n,
    look: { note: 'privateNote', layout: n === 4 ? '自由拼贴' : '整版摄影' },
  })).reverse();
  const prompt = '参考第五张图的排版，参考第八张图的人物。\n' + '光'.repeat(1900);
  const brief = buildBrief({ prompt, references: refs,
    layout: { title: 'privateTitle', subtitle: 'privateCopy' },
    brand: { logoId: 'privateLogo', rules: '保留球网\n"注意留白"' },
  });
  assert.doesNotMatch(brief, /private/);
  const parsed = data(brief);
  assert.equal(parsed.总提示词, prompt);
  assert.equal(parsed.品牌要求, '保留球网\n"注意留白"');
  assert.equal(parsed.参考图.length, 9);
  assert.deepEqual(parsed.参考图[0], { 图号: '图1', 用途: '用途8' });
  assert.deepEqual(parsed.参考图[8], { 图号: '图9', 用途: '用途0' });
});

test('prompt-only generation is useful without any matching category', () => {
  const brief = buildBrief({ prompt: '雨后，球拍倚在长椅上。', ratio: '4:3', account: 'union' });
  assert.match(brief, /4:3 无字底图/);
  assert.match(brief, /UNION 优尼恩/);
  assert.doesNotMatch(brief, /undefined|NaN|逐幅看图|现有文字层/);
  assert.deepEqual(data(brief).参考图, []);
});

test('numbered layout references are retained without mixing accounts', () => {
  const brand = { account: 'ceramic', name: '陶坊' };
  const brief = buildBrief({ account: 'ceramic', prompt: '瓷碗陈列', brand });
  assert.equal(data(brief).品牌, '陶坊');
  assert.throws(() => buildBrief({ ...sample, brand }), /画面与品牌账号不一致/);
  const refs = [{ look: { layout: '整版摄影' } }, { look: { layout: '自由拼贴' } }];
  for (const prompt of ['参考第二张图的排版', '图 2 参考版式']) {
    assert.match(buildBrief({ prompt, references: refs }), /仅供预留排版区域.*自由拼贴/);
  }
  assert.doesNotMatch(buildBrief({account:'ceramic', prompt: '茶具陈列海报'}), /UNION|场线|网球|运动纪实/);
});
