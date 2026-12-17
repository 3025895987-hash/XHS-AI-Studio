import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { readPsd } from 'ag-psd';
import { strFromU8, unzipSync } from 'fflate';
import sharp from 'sharp';
import { renderExport } from './export.mjs';
import { createStore } from './store.mjs';

const transparent = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=',
  'base64');
const black = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64');
const slide = {
  imageId: 'photo', ratio: '3:4', title: '周末\n网球训练营', subtitle: '张家港 · UNION HUB',
  color: '#ffddee', fontSize: 88, align: 'center', x: 50, y: 30, shade: 43, zoom: 1.25,
  offsetX: 20, offsetY: 100, brand: 'UNION HUB 张家港', logoId: '',
};
const project = { title: '网球日记', caption: '上场吧！\n#网球', pages: [slide] };
const blank = { ...slide, imageId: '', shade: 0, title: '', subtitle: '', brand: '', color: '#181c1a' };
const resolveImage = id => ({ photo: transparent, logo: black })[id];
const read = bytes => readPsd(bytes, {
  useImageData: true, useRawThumbnail: true, throwForMissingFeatures: true,
});

test('blank pages round-trip through drafts and versions without weakening image validation', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = createStore(db, '', id => {
    if (!resolveImage(id)) throw Error('unknown image');
  });
  const first = store.saveProject({ ...project, account: 'union', status: 'draft', pages: [blank] });
  assert.deepEqual(store.projects()[0].pages, [blank]);
  const pages = [slide, { ...blank, title: '网球体验' }];
  store.saveProject({ ...first, pages }, first.id);
  assert.deepEqual(store.versions(first.id).map(p => p.pages), [pages, [blank]]);
  for (const imageId of [undefined, null, ' ', 'missing']) {
    assert.throws(() => store.project({ ...first, pages: [{ ...blank, imageId }] }), /unknown image/);
  }
  assert.throws(() => store.project({ ...first, pages: [{ ...blank, logoId: 'missing' }] }), /unknown image/);
});

test('custom sizes persist per page, while presets and old versions keep their resolution', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = createStore(db, '', resolveImage);
  const first = store.saveProject({ ...project, account: 'union', status: 'draft' });
  const size = { width: 1920, height: 1080 };
  const edited = store.saveProject({ ...first, pages: [{ ...slide, size }, blank] }, first.id);
  assert.deepEqual(edited.pages, [{ ...slide, ratio: '16:9', size }, blank]);
  assert.deepEqual(store.projects(), [edited]);
  assert.deepEqual(store.versions(first.id), [edited, first]);
  for (const invalid of [null, {}, { width: 400 }, { width: '720', height: 400 },
    { width: 800, height: 1.5 }, { width: 4097, height: 720 }, { width: 64, height: 63 }]) {
    assert.throws(() => store.project({ ...first, pages: [{ ...slide, size: invalid }] }), /宽度和高度/);
  }
  assert.throws(() => store.project({ ...first, pages: [{ ...slide, ratio: '0:0' }] }), /画幅/);
});

test('custom ZIP sizes, cropped photos, logo and editable text agree with the PNG', async () => {
  const pages = [
    { ...slide, size: { width: 540, height: 720 }, logoId: 'logo' },
    { ...slide, size: { width: 1440, height: 810 }, ratio: '16:9' },
    { ...blank, size: { width: 731, height: 959 }, ratio: '731:959' },
  ];
  const files = unzipSync(await renderExport({ project: { ...project, pages }, format: 'zip', resolveImage }));
  for (const [i, page] of pages.entries()) {
    const psd = read(files['0' + (i + 1) + '.psd']);
    const { data, info } = await sharp(files['0' + (i + 1) + '.png'])
      .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([psd.width, psd.height], [page.size.width, page.size.height]);
    assert.deepEqual([info.width, info.height], [psd.width, psd.height]);
    assert.ok(data.equals(Buffer.from(psd.imageData.data)));
    if (i === 0) {
      const [, photo, , logo, title, subtitle] = psd.children;
      assert.deepEqual(photo.placedLayer.transform, [-72, -180, 828, -180, 828, 720, -72, 720]);
      assert.deepEqual(logo.placedLayer.transform, [32, 30, 72, 30, 72, 70, 32, 70]);
      assert.equal(title.text.style.fontSize, 44);
      assert.equal(subtitle.text.style.fontSize, 18);
      assert.equal(title.text.transform[4], 270);
    }
  }
});

test('ZIP keeps white pages, editable text and photos distinct without fetching a blank image', async () => {
  const pages = [blank, { ...blank, title: '网球体验', shade: 43 }, slide];
  const files = unzipSync(await renderExport({
    project: { ...project, noteTitle: '球场见！🎾', pages }, format: 'zip',
    resolveImage(id) {
      assert.equal(id, 'photo');
      return resolveImage(id);
    },
  }));
  const white = read(files['01.psd']);
  assert.deepEqual(white.children.map(l => l.name), ['白色背景']);
  const pixels = await sharp(files['01.png']).raw().toBuffer();
  assert.ok(pixels.equals(Buffer.alloc(1080 * 1440 * 3, 255)));
  const text = read(files['02.psd']);
  assert.deepEqual(text.children.map(l => l.name), ['白色背景', '标题']);
  assert.equal(text.children[1].text.text, '网球体验');
  const captioned = await sharp(files['02.png']).ensureAlpha().raw().toBuffer();
  assert.equal(strFromU8(files['caption.txt']), '球场见！🎾\n\n' + project.caption);
  assert.equal(captioned[0], 255);
  assert.ok(captioned.includes(24));
  assert.ok(captioned.equals(Buffer.from(text.imageData.data)));
  assert.ok(read(files['03.psd']).children.some(l => l.name === '照片'));
});

test('PSD keeps editable Chinese, line breaks, style, smart objects and a matching PNG preview', async () => {
  const result = await renderExport({ project, format: 'psd', resolveImage });
  assert.ok(Buffer.isBuffer(result));
  assert.equal(result.toString('ascii', 0, 4), '8BPS');
  const psd = read(result);
  assert.deepEqual([psd.width, psd.height], [1080, 1440]);
  assert.ok(psd.imageResources.thumbnailRaw.data.length > 0);
  assert.deepEqual(psd.children.map(l => l.name),
    ['白色背景', '照片', '遮罩', '品牌标识', '标题', '副标题']);
  const [, photo, shade, brand, title, subtitle] = psd.children;
  assert.equal(photo.placedLayer.id, psd.linkedFiles[0].id);
  assert.deepEqual(photo.placedLayer.transform, [-144, -360, 1656, -360, 1656, 1440, -144, 1440]);
  assert.equal(shade.opacity, Math.round(0.43 * 255) / 255);
  assert.deepEqual(brand.text.styleRuns.map(run => run.style.font.name), ['Arial-BoldMT', 'MicrosoftYaHei-Bold']);
  assert.equal(title.text.text, slide.title);
  assert.equal(title.text.style.font.name, 'MicrosoftYaHei-Bold');
  assert.equal(title.text.style.fontSize, 88);
  assert.equal(title.text.style.leading, 107.36);
  assert.equal(title.text.style.autoLeading, false);
  assert.equal(title.text.paragraphStyle.justification, 'center');
  assert.equal(title.text.transform[4], 540);
  assert.equal(subtitle.text.text, slide.subtitle);
  assert.equal(subtitle.text.style.font.name, 'MicrosoftYaHei');
  assert.equal(subtitle.text.style.fontSize, 36);
  assert.ok(title.top > 400 && title.bottom < subtitle.top);
  const png = await renderExport({ project, format: 'png', resolveImage });
  const pixels = await sharp(png).ensureAlpha().raw().toBuffer();
  assert.ok(pixels.equals(Buffer.from(psd.imageData.data)));
  assert.ok(Math.abs(pixels[0] - 145) <= 1); // Transparent photo over white with 43% shade.
});

test('ZIP pairs ordered pages with both formats and UTF-8 copy, logo supersedes brand', async () => {
  const pages = [
    { ...slide, title: '', logoId: 'logo', ratio: '4:3', align: 'right', x: 90 },
    { ...slide, title: '', subtitle: '', brand: '', ratio: '9:16', shade: 0 },
  ];
  const args = { project: { ...project, pages }, resolveImage };
  const zip = await renderExport({ ...args, format: 'zip' });
  assert.ok(Buffer.isBuffer(zip));
  const files = unzipSync(zip);
  assert.deepEqual(Object.keys(files).sort(), ['01.png', '01.psd', '02.png', '02.psd', 'caption.txt']);
  assert.equal(strFromU8(files['caption.txt']), project.title + '\n\n' + project.caption);
  const first = read(files['01.psd']);
  assert.equal(first.height, 810);
  assert.equal(first.linkedFiles.length, 2);
  const logo = first.children.find(l => l.name === '品牌标识');
  assert.ok(!logo.text);
  assert.deepEqual(logo.placedLayer.transform, [64, 60, 144, 60, 144, 140, 64, 140]);
  const sub = first.children.at(-1);
  assert.equal(sub.text.paragraphStyle.justification, 'right');
  assert.equal(sub.text.transform[4], 972);
  assert.ok(sub.top >= 243 && sub.top < 260);
  const second = read(files['02.psd']);
  assert.equal(second.height, 1920);
  assert.deepEqual(second.children.map(l => l.name), ['白色背景', '照片', '遮罩']);
  assert.equal(second.children.at(-1).opacity, 0);
  const png = await renderExport({ ...args, format: 'png', index: 1 });
  assert.ok(png.equals(files['02.png']));
});

test('embedded original preserves the uncropped photo at source resolution', async () => {
  const photo = await sharp({ create: { width: 90, height: 120, channels: 3, background: '#345678' } })
    .composite([{ input: black, left: 0, top: 0 }]).webp().toBuffer();
  const bytes = await renderExport({ project, format: 'psd', resolveImage: () => photo });
  const psd = read(bytes);
  assert.equal(psd.children[0].name, '照片');
  assert.deepEqual(psd.children[0].placedLayer.transform, [-54, -360, 1296, -360, 1296, 1440, -54, 1440]);
  const { data, info } = await sharp(psd.linkedFiles[0].data).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [90, 120]);
  assert.ok(data.equals(await sharp(photo).raw().toBuffer()));
});

test('missing material and invalid page or format fail cleanly', async () => {
  const args = { project, format: 'png', resolveImage };
  await assert.rejects(renderExport({ ...args, index: 1 }), /页码/);
  await assert.rejects(renderExport({ ...args, format: 'jpg' }), /格式/);
  await assert.rejects(renderExport({ ...args, resolveImage: () => undefined }), /找不到/);
  await assert.rejects(renderExport({ ...args, resolveImage: () => Buffer.from('oops') }), /无法读取/);
});
