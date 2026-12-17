import { createCanvas } from '@napi-rs/canvas';
import sharp from 'sharp';
import { layoutSize } from '../shared/canvas.mjs';

export function posterGuide({ ratio = '3:4', size }) {
  const { width, height } = layoutSize(ratio);
  return [
    '最终回复只输出一个 JSON 对象，包含 noteTitle（单行笔记标题）、caption（分段配文和话题）和 poster（画面文字与排版），不得输出路径、Markdown 或分析。换行用 \\n 转义。',
    'poster 格式为 {"title":"主标题","subtitle":"可选短副标题","x":50,"y":12,"align":"center","fontSize":96,"color":"#ffffff","shade":0,"blocks":[{"label":"活动名","text":"活动名称","x":10,"y":52,"align":"left","fontSize":52,"color":"#ffe3a6","width":38}]}。示例只给格式，按实际成图设计。',
    '画面上只排本次内容。主标题用用户指定的原话，未指定时提炼短标题。不要用整句笔记标题、话题、表情、排版指示或占位符。保留全部项目及明示的场次信息。日期、地址、费用、报名条件等只能来自本次明确输入，禁止沿用参考图和范文的旧活动信息。',
    '看清参考海报的层级、分区和字号关系。活动海报将每个项目、日期、地点等分开成块，最多 8 块。有两个并列项目时，可沿画面结构线分区，保持阅读顺序。摄影封面可用空数组。需要品牌字标时在 blocks 中用 label 为“品牌”的独立块，工作台会填入当前品牌。不要重复。',
    size && `成品尺寸 ${size.width} × ${size.height} 像素。工作台将按比例缩放排版和字号。`,
    `按排版画布 ${Math.round(width)} × ${Math.round(height)} 设计。` + 'x 为文字对齐锚点距左百分比，y 为文字顶边距上百分比，width 为可用宽度百分比。align 取 left、center 或 right。字号为像素，主标题 64–140，每行不超 10 个汉字，副标题紧跟主标题下方，约 36 像素。独立块字号 24–96，行高 1.22。色值为六位十六进制，shade 为全图压暗百分比 0–45。逐块核对文字清晰且不重叠、不跨线、不挡脸。',
  ].join('\n');
}

const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const num = (n, fallback) => Number.isFinite(n) ? n : fallback;
const color = (s, fallback) => typeof s === 'string' && /^#[\da-f]{6}$/i.test(s) ? s : fallback;
function clean(value, limit) {
  if (typeof value !== 'string' || value.length > limit ||
      /[\0]|(?:file:\/\/|[a-z]:\\|generated_images[\\/]|https?:\/\/)/i.test(value)) return '';
  return value.trim().replace(/\r\n?/g, '\n').replace(/\n+/g, '\n');
}

// Use the same type metrics as the exported text layers. Keep forced line breaks.
const measure = createCanvas(1, 1).getContext('2d');
function widthOf(text, size, latin = false) {
  measure.font = (latin ? '900 ' : '700 ') + size + 'px ' + (latin ? '"Arial Black", Arial' : '"Microsoft YaHei", "Noto Sans CJK SC"');
  return Math.max(...text.split('\n').map(line => measure.measureText(line).width));
}

function fit(raw, text, { width: canvasWidth, height }, heading = false, subtitle = '') {
  const align = ['left','center','right'].includes(raw.align) ? raw.align : 'center';
  const anchor = { left:0, center:0.5, right:1 }[align];
  const maxWidth = clamp(num(raw.width, 88), 12, 92) * canvasWidth / 100;
  const latin = !heading && /^[\x20-\x7e\n]+$/.test(text);
  let size = clamp(Math.round(num(raw.fontSize, heading ? 96 : 48)), 24, heading ? 160 : 110);
  const lines = text.split('\n').length;
  const extra = subtitle ? 24 + subtitle.split('\n').length * 36 * 1.45 : 0;
  const available = height * (heading ? 0.65 : 0.42) - extra;
  size = Math.max(24, Math.min(size, Math.floor(available / (lines * 1.22)),
    Math.floor(size * maxWidth / Math.max(1, widthOf(text, size, latin)))));
  const width = Math.max(widthOf(text, size, latin), widthOf(subtitle, 36)) / canvasWidth * 100;
  const depth = (lines * size * 1.22 + extra) / height * 100;
  if (width > 94 || depth > 80) return null;
  const x = clamp(num(raw.x, 6 + 88 * anchor), 3 + width * anchor, 97 - width * (1 - anchor));
  const y = clamp(num(raw.y, heading ? 12 : 55), 3, 97 - depth);
  const left = x - width * anchor;
  return { style:{ x, y, align, fontSize:size, color:color(raw.color, '#ffffff') },
    left, right:left+width, depth };
}

function wrap(text, limit) {
  return text.split('\n').map(line => {
    const parts = Array.from(line);
    const perLine = Math.ceil(parts.length / Math.max(1, Math.ceil(parts.length / limit)));
    const lines = [];
    while (parts.length) lines.push(parts.splice(0, perLine).join(''));
    return lines.join('\n');
  }).join('\n');
}

export function composePoster(input, raw) {
  if (input.mode === 'background') return null;
  const title = wrap(clean(raw?.title, 48), 10);
  if (!title) return null;
  const canvas = layoutSize(input.ratio);
  const subtitle = wrap(clean(raw.subtitle, 48), 23);
  const heading = fit(raw, title, canvas, true, subtitle);
  if (!heading) return null;
  const blocks = [], placed = [heading];
  const brand = input.brand?.name?.trim();
  const items = Array.isArray(raw.blocks) ? raw.blocks.slice(0, 8) : [];
  for (const item of items) {
    const label = clean(item?.label, 24) || '画面信息';
    const text = clean(label === '品牌' ? brand : item?.text, 100);
    if (!text || text === title || text === subtitle) continue;
    const box = fit(item, text, canvas);
    if (!box) continue;
    const { style, depth, left, right } = box;
    // Resolve collisions on the same horizontal span, preferring the intended row.
    const rows = placed.filter(p => p.left < right && p.right > left);
    const candidates = [style.y, ...rows.flatMap(p => [p.style.y + p.depth + 0.6, p.style.y - depth - 0.6])];
    const y = candidates.sort((a,b) => Math.abs(a-style.y) - Math.abs(b-style.y))
      .find(y => y >= 3 && y+depth <= 97 && rows.every(p => y >= p.style.y + p.depth || y+depth <= p.style.y));
    if (y === undefined) continue;
    style.y = y;
    placed.push(box);
    blocks.push({label, text, ...style});
  }
  return { title, subtitle, ...heading.style, blocks, shade:clamp(num(raw.shade, 0), 0, 45) };
}

// Evaluate each text area on the same centered cover crop as Artwork and export.
// Keep the chosen palette unless the proposed ink would blend into the background.
export async function checkContrast(poster, buffer, ratio) {
  if (!poster) return;
  const canvas = layoutSize(ratio);
  const height = Math.round(108 * canvas.height / canvas.width);
  const pixels = await sharp(buffer, { limitInputPixels: 60000000 })
    .resize(108, height).flatten({background:'#fff'}).toColourspace('srgb').raw().toBuffer();
  const linear = c => (c <= 10 ? c / 3294.6 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  const luma = (r, g, b) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  const opacity = 1 - poster.shade / 100;
  for (const item of [poster, ...poster.blocks]) {
    const main = item === poster;
    const text = main ? poster.title : item.text;
    const box = fit(item, text, canvas, main, main ? poster.subtitle : '');
    if (!box) continue;
    const samples = [];
    for (let y = Math.floor(item.y * height / 100); y < Math.min(height, (item.y + box.depth) * height / 100); y++) {
      for (let x = Math.floor(box.left * 1.08); x < box.right * 1.08; x++) {
        const i = (y * 108 + x) * 3;
        samples.push(luma(pixels[i]*opacity, pixels[i+1]*opacity, pixels[i+2]*opacity));
      }
    }
    const bg = samples.sort((a,b) => a-b)[Math.floor(samples.length / 2)];
    const ink = luma(...item.color.slice(1).match(/../g).map(hex => parseInt(hex, 16)));
    if ((Math.max(ink,bg)+0.05) / (Math.min(ink,bg)+0.05) < 3) {
      item.color = bg > 0.18 ? '#101613' : '#ffffff';
    }
  }
}
