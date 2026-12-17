import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { accountMaterials, imageMetrics } from './skill-materials.mjs';

const account = 'coffee';
const ready = (id, ...ids) => ({ id, account, status: 'ready', pages: ids.map(imageId => ({ imageId })) });
const upload = id => ({ id, kind: 'upload', account, width: 600, height: 800 });

test('keeps an imported note and its caption once without changing the library', () => {
  const look = Object.defineProperty({ layout: '整版摄影' }, 'sat', { value: 52 });
  const post = Object.defineProperty({
    id: 'A1', noteId: 'coffee-day', account, title: '今天的豆子', images: [
      { id: 'A1-1', look, url: '/private.webp', name: 'private' },
      { id: 'B1-1', account: 'other' },
    ],
  }, 'caption', { value: '手冲第一杯。' });
  const posts = [post, post, { ...post, id: 'B1', account: 'other' },
    { ...post, id: 'draft', status: 'draft' }, { ...post, id: 'ref', xhs: {} },
    { ...post, id: 'video', video: true }];
  const assets = [upload('A1-1'), upload('new')];
  const projects = [ready('A1', 'new'), ready('newer', 'A1-1', 'new', 'new'),
    { ...ready('older', 'new'), caption: '另一篇配文' }];
  const before = JSON.stringify({ posts, assets, projects });
  const rows = accountMaterials({ account, posts, projects, assets });
  assert.deepEqual(rows.map(p => p.id), ['A1', 'newer', 'older']);
  assert.deepEqual(rows.map(p => p.images.map(pic => pic.id)), [['A1-1'], ['new'], []]);
  assert.equal(rows[0].noteId, 'coffee-day');
  assert.equal(rows[0].caption, '手冲第一杯。');
  assert.equal(rows[0].images[0].look.sat, 52);
  assert.equal(rows[1].images[0].look.phase, '展开');
  assert.equal(rows[2].caption, '另一篇配文');
  assert.doesNotMatch(JSON.stringify(rows), /private/);
  assert.equal(JSON.stringify({ posts, assets, projects }), before);
});

test('only finalized copy and pictures actually used by that account contribute, including copy-only notes', () => {
  const assets = [
    upload('unused'), upload('draft'), upload('another-project'),
    { ...upload('other'), account: 'other' }, { ...upload('unassigned'), account: undefined },
    { ...upload('xhs'), xhs: { caption: '对标文案' } }, { ...upload('logo'), kind: 'logo' },
    { ...upload('ref'), kind: 'reference' },
  ];
  const projects = [
    { ...ready('draft', 'draft'), status: 'draft', caption: '草稿' },
    { ...ready('different', 'another-project'), account: 'other', caption: '跨账号' },
    { ...ready('text', 'other', 'unassigned', 'xhs', 'logo', 'ref', '', 'missing'),
      noteTitle: '  新豆来了  ', caption: ' 第一杯\n\n#咖啡 ' },
    { ...ready('caption'), title: '未使用的原提示词', caption: '只有配文' },
    { ...ready('empty'), title: '空作品名', caption: '  ' },
  ];
  const rows = accountMaterials({ account, projects, assets });
  assert.deepEqual(rows, [
    { id: 'text', account, title: '新豆来了', caption: '第一杯\n\n#咖啡', images: [] },
    { id: 'caption', account, title: '', caption: '只有配文', images: [] },
  ]);
  assert.deepEqual(accountMaterials({ projects, assets }), []);
  assert.deepEqual(accountMaterials({ account, projects: [{ ...projects[2], status: 'draft' }], assets }), []);
});

test('layout and visual statistics omit source paths, names, prompt, reference data and editable layer text', () => {
  const stats = { sat: 0, swatches: [['#FAFAFA', 98]], lumaP10_50_90: [12, 150, 240] };
  const assets = [
    { ...upload('one'), name: 'private.png', path: 'private/path', metrics: { ...stats, extra: 'private' } },
    { ...upload('two'), kind: 'generated', generation: { prompt: 'private', references: ['private'] } },
    { ...upload('three'), metrics: { sat: -1, swatches: [['private', 70]], lumaP10_50_90: ['private'] } },
  ];
  const project = { ...ready('one-post', 'one', 'two', 'three'), title: 'private' };
  Object.assign(project.pages[0], {
    title: 'private', ratio: '3:4', align: 'left', y: 12, color: '#DEDede',
    blocks: [{ text: 'private', color: '#ffcd11' }, { text: '', color: '#ffffff' }],
  });
  Object.assign(project.pages[1], { subtitle: 'private', align: 'center', y: 80 });
  const [row] = accountMaterials({ account, assets, projects: [project] });
  const [cover, body, end] = row.images.map(pic => pic.look);
  assert.doesNotMatch(JSON.stringify(row), /private/);
  assert.equal(cover.layout, '图文分区编辑');
  assert.match(cover.role, /上部.*左对齐.*1组/);
  assert.equal(cover.phase, '封面');
  assert.equal(cover.ratio, '3:4');
  assert.deepEqual(cover.designColors, ['#DEDEDE', '#FFCD11']);
  for (const [key, value] of Object.entries(stats)) assert.deepEqual(cover[key], value);
  assert.equal(body.layout, '单图叠字');
  assert.match(body.role, /下部.*居中/);
  assert.equal(body.sat, undefined);
  assert.equal(end.layout, '整版铺图');
  assert.equal(end.phase, '末页');
  assert.equal(end.sat, undefined);
});

test('pixel metrics work for tiny or transparent images and reject filenames', async () => {
  const solid = background => sharp({ create: { width: 1, height: 1, channels: 4, background } }).png().toBuffer();
  assert.deepEqual(await imageMetrics(await solid('#ff0000')), {
    lumaP10_50_90: [76, 76, 76], sat: 100, swatches: [['#FF0000', 100]],
  });
  assert.deepEqual(await imageMetrics(await solid('#00000000')), {
    lumaP10_50_90: [255, 255, 255], sat: 0, swatches: [['#FFFFFF', 100]],
  });
  const mixed = await sharp({ create: { width: 5, height: 1, channels: 3, background: '#888888' } })
    .composite([{ input: await solid('#000000'), left: 0, top: 0 },
      { input: await solid('#ffffff'), left: 4, top: 0 }]).png().toBuffer();
  const metrics = await imageMetrics(mixed);
  assert.deepEqual(metrics.lumaP10_50_90, [0, 136, 255]);
  assert.deepEqual(metrics.swatches[0], ['#888888', 60]);
  assert.equal(metrics.sat, 0);
  await assert.rejects(imageMetrics('private.png'), /需要图片数据/);
  await assert.rejects(imageMetrics(Buffer.from('invalid')));
});
