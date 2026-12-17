import { randomUUID } from 'node:crypto';
import { createCanvas, ImageData, loadImage } from '@napi-rs/canvas';
import { initializeCanvas, writePsdBuffer } from 'ag-psd';
import { strToU8, zipSync } from 'fflate';
import sharp from 'sharp';
import { check, StudioError } from './catalog.mjs';
import { pageCanvas } from './store.mjs';
import { layoutSize, presetSize } from '../shared/canvas.mjs';

initializeCanvas(createCanvas, (width, height) => new ImageData(width, height));

const fonts = {
  title: ['700', '"Microsoft YaHei", "Noto Sans CJK SC"', 'MicrosoftYaHei-Bold'],
  subtitle: ['400', '"Microsoft YaHei", "Noto Sans CJK SC"', 'MicrosoftYaHei'],
  brand: ['700', 'Arial, "Liberation Sans", "Microsoft YaHei", "Noto Sans CJK SC"', 'Arial-BoldMT'],
  display: ['900', '"Arial Black", Arial, "Liberation Sans"', 'Arial-Black'],
};

async function readImage(path) {
  check(path, '找不到导出所需的素材', 404);
  try {
    // A self-contained, oriented PNG also works in Photoshop versions without WebP.
    const { data, info } = await sharp(path, { limitInputPixels: 60_000_000 })
      .autoOrient().png({ compressionLevel: 2 }).toBuffer({ resolveWithObject: true });
    return { image: await loadImage(data), data, hasAlpha: info.channels === 4 };
  } catch {
    throw new StudioError('无法读取图片，请检查素材后重试', 422);
  }
}

async function renderPage(page, format, resolveImage) {
  check(/^#[0-9a-f]{6}$/i.test(page.color), '请选择有效的文字颜色');
  const { size, ratio } = pageCanvas(page);
  const { width, height } = size ?? presetSize(ratio);
  const unit = width / layoutSize(ratio).width;
  const canvas = createCanvas(width, height);
  const composite = canvas.getContext('2d');
  const layer = createCanvas(width, height);
  const ctx = layer.getContext('2d');
  const children = [];
  const linkedFiles = [];
  const needsPsd = format !== 'png';

  // Use one paint operation for the PNG, the PSD composite and each layer's preview.
  function commit(name, properties = {}) {
    if (needsPsd) {
      children.push({ name, ...properties, imageData: ctx.getImageData(0, 0, width, height) });
    }
    composite.globalAlpha = properties.opacity ?? 1;
    composite.drawImage(layer, 0, 0);
    ctx.clearRect(0, 0, width, height);
  }

  function whiteBackground() {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    commit('白色背景');
  }

  async function placeImage(id, logo) {
    const { image, data, hasAlpha } = await readImage(resolveImage(id));
    if (hasAlpha && !logo) whiteBackground();
    const scale = logo
      ? Math.min(176 / image.width, 80 / image.height) * unit
      : Math.max(width / image.width, height / image.height) * (page.zoom ?? 1);
    const w = image.width * scale;
    const h = image.height * scale;
    const x = logo ? 64 * unit : (width - w) * (page.offsetX ?? 50) / 100;
    const y = logo ? 60 * unit : (height - h) * (page.offsetY ?? 50) / 100;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, x, y, w, h);
    const name = logo ? '品牌标识' : '照片';
    if (!needsPsd) return commit(name);

    // The layer preview is cropped to the canvas. Embed the entire source so the
    // designer can still move, rescale or replace it without losing the edges.
    const fileId = randomUUID();
    linkedFiles.push({ id: fileId, name: logo ? 'logo.png' : 'photo.png', data });
    commit(name, {
      placedLayer: {
        id: fileId, placed: randomUUID(), type: 'raster',
        width: image.width, height: image.height,
        transform: [x, y, x + w, y, x + w, y + h, x, y + h],
        resolution: { units: 'Density', value: 72 },
      },
    });
  }

  function type(name, value, font, size, leading, x, top, align, color = page.color) {
    if (!value) return 0;
    size *= unit;
    leading *= unit;
    const rgb = Number.parseInt(color.slice(1), 16);
    const fillColor = { r: rgb >> 16, g: (rgb >> 8) & 255, b: rgb & 255 };
    const text = value.replace(/\r\n?/g, '\n');
    const lines = text.split('\n');
    const [weight, family, psName] = fonts[font];
    // Keep the same Latin/CJK fallback in the editable brand as in Canvas.
    const styleRuns = font === 'brand' && /[^\x00-\xff]/.test(text)
      ? text.match(/[\x00-\xff]+|[^\x00-\xff]+/g).map(run => ({
        length: run.length,
        style: { font: { name: run.charCodeAt(0) <= 255 ? psName : fonts.title[2] } },
      }))
      : undefined;
    ctx.font = `${weight} ${size}px ${family}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = color;
    const metrics = ctx.measureText('Hg');
    // CSS positions the line box by its top edge. Photoshop anchors point
    // text at the first baseline. Keep that baseline stable across strings.
    const baseline = top + (leading + metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2;
    lines.forEach((line, i) => ctx.fillText(line, x, baseline + i * leading));
    commit(name, {
      text: {
        text, styleRuns, shapeType: 'point', antiAlias: 'smooth',
        transform: [1, 0, 0, 1, x, baseline],
        paragraphStyle: { justification: align, autoHyphenate: false },
        style: {
          font: { name: psName }, fontSize: size, autoLeading: false,
          leading, fillColor, fillFlag: true,
        },
      },
    });
    return lines.length * leading;
  }

  if (page.imageId === '') {
    whiteBackground();
  } else {
    await placeImage(page.imageId, false);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);
    commit('遮罩', { opacity: (page.shade ?? 0) / 100 });
  }
  if (page.logoId) await placeImage(page.logoId, true);
  else type('品牌标识', page.brand, 'brand', 40, 48, 64 * unit, 60 * unit, 'left');

  const x = width * page.x / 100;
  const top = height * page.y / 100;
  const titleHeight = type('标题', page.title, 'title', page.fontSize,
    page.fontSize * 1.22, x, top, page.align);
  type('副标题', page.subtitle, 'subtitle', 36, 36 * 1.45,
    x, top + (titleHeight ? titleHeight + 24 * unit : 0), page.align);
  for (const block of page.blocks ?? []) {
    const font = /^[\x20-\x7e\n]+$/.test(block.text) ? 'display' : 'title';
    type(block.label, block.text, font, block.fontSize, block.fontSize * 1.22,
      width * block.x / 100, height * block.y / 100, block.align, block.color);
  }

  const imageData = composite.getImageData(0, 0, width, height);
  const png = format !== 'psd' ? await sharp(imageData.data, { raw: { width, height, channels: 4 } })
    .removeAlpha().png().toBuffer() : undefined;
  const psd = needsPsd ? writePsdBuffer(
    { width, height, imageData, children, linkedFiles },
    { trimImageData: true, noBackground: true, generateThumbnail: true },
  ) : undefined;
  return { png, psd };
}

export async function renderExport({ project, format, index = 0, resolveImage }) {
  check(['png', 'psd', 'zip'].includes(format), '不支持这个导出格式');
  check(project.pages.length > 0, '请先添加页面');
  if (format !== 'zip') {
    check(Number.isInteger(index) && project.pages[index], '请选择有效的页码');
    const page = await renderPage(project.pages[index], format, resolveImage);
    return page[format];
  }

  const files = {};
  // Only one page of uncompressed canvas data needs to be live at a time.
  for (const [i, page] of project.pages.entries()) {
    const { png, psd } = await renderPage(page, format, resolveImage);
    const number = String(i + 1).padStart(2, '0');
    files[number + '.png'] = png;
    files[number + '.psd'] = psd;
  }
  files['caption.txt'] = strToU8([project.noteTitle ?? project.title, project.caption].filter(Boolean).join('\n\n'));
  const zip = zipSync(files, { level: 0 });
  return Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength);
}
