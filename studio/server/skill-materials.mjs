import sharp from 'sharp';

const round = value => Math.round(value * 100) / 100;
const hex = value => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
const text = value => typeof value === 'string' ? value.trim() : '';

// 8-bit luma, HSV saturation in percent, and the
// mean RGB of each dominant 3-bit-per-channel bin with its share of all pixels.
export async function imageMetrics(buffer) {
  if (!Buffer.isBuffer(buffer)) throw new TypeError('需要图片数据');
  const pixels = await sharp(buffer, { limitInputPixels: 60_000_000, failOn: 'error' })
    .resize(384, 384, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#fff' }).toColourspace('srgb').raw().toBuffer();
  const total = pixels.length / 3;
  const luma = new Uint32Array(256);
  const bins = new Map();
  let saturation = 0;
  for (let i = 0; i < pixels.length; i += 3) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    luma[Math.round(0.299 * r + 0.587 * g + 0.114 * b)]++;
    const high = Math.max(r, g, b);
    if (high) saturation += (high - Math.min(r, g, b)) / high;
    const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
    let bin = bins.get(key);
    if (!bin) {
      bin = { count: 0, r: 0, g: 0, b: 0 };
      bins.set(key, bin);
    }
    bin.count++;
    bin.r += r;
    bin.g += g;
    bin.b += b;
  }
  const lumaP10_50_90 = [0.1, 0.5, 0.9].map(p => {
    let count = 0;
    return luma.findIndex(n => (count += n) >= p * total);
  });
  const swatches = [...bins.values()].sort((a, b) => b.count - a.count).slice(0, 5)
    .map(({ count, r, g, b }) => {
      const color = [r, g, b].map(v => Math.round(v / count).toString(16).padStart(2, '0')).join('');
      return ['#' + color.toUpperCase(), round(100 * count / total)];
    });
  return { lumaP10_50_90, sat: round(100 * saturation / total), swatches };
}

function pageLook(page, index, count, metrics) {
  const heading = Boolean(text(page.title) || text(page.subtitle));
  const blocks = (page.blocks || []).filter(b => text(b.text));
  const colors = [...(heading ? [page.color] : []), ...blocks.map(b => b.color)].filter(hex);
  const y = page.y < 33 ? '上部' : page.y > 66 ? '下部' : '中部';
  const align = { left: '左对齐', center: '居中', right: '右对齐' }[page.align];
  const role = [heading && '标题' + (Number.isFinite(page.y) ? '位于' + y : '') + (align || ''),
    blocks.length && blocks.length + '组独立信息'].filter(Boolean).join('，');
  const look = {
    phase: count === 1 ? '单页' : index === 0 ? '封面' : index === count - 1 ? '末页' : '展开',
    ratio: page.ratio,
    // Editable layers tell us the composition but not whether the underlying
    // image is a photograph, an illustration or already carries lettering.
    layout: blocks.length ? '图文分区编辑' : heading ? '单图叠字' : '整版铺图',
    style: blocks.length ? '信息设计' : heading ? '标题叠加' : '单图展示',
    role: role || '整版底图', designColors: [...new Set(colors.map(c => c.toUpperCase()))],
  };
  // Legacy assets may have no metrics. Never copy the asset, its name, the
  // original generation prompt, or actual text from the page into the guide.
  const { lumaP10_50_90, sat, swatches } = metrics || {};
  if (Array.isArray(lumaP10_50_90) && lumaP10_50_90.length === 3 &&
      lumaP10_50_90.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) look.lumaP10_50_90 = lumaP10_50_90;
  if (Number.isFinite(sat) && sat >= 0 && sat <= 100) look.sat = sat;
  if (Array.isArray(swatches)) look.swatches = swatches.filter(pair => Array.isArray(pair) &&
    pair.length === 2 && hex(pair[0]) && Number.isFinite(pair[1]) && pair[1] > 0 && pair[1] <= 100).slice(0, 5);
  return look;
}

export function accountMaterials({ account, posts = [], projects = [], assets = [] }) {
  if (!text(account)) return [];
  const rows = [], seenPosts = new Set(), seenImages = new Set();
  for (const post of posts) {
    if (post.account !== account || post.video || post.xhs || post.status === 'draft' ||
        post.kind === 'reference' || post.kind === 'logo' || seenPosts.has(post.id)) continue;
    seenPosts.add(post.id);
    const images = [];
    for (const pic of post.images || []) {
      if (!pic?.id || (pic.account != null && pic.account !== account) || pic.xhs ||
          pic.kind === 'reference' || pic.kind === 'logo' || seenImages.has(pic.id)) continue;
      seenImages.add(pic.id);
      images.push({ id: pic.id, account, width: pic.width, height: pic.height, look: pic.look ?? pic.metrics });
    }
    rows.push({ id: post.id, noteId: post.noteId, account, title: post.title, caption: post.caption,
      type: post.type, series: post.series, images });
  }

  const eligible = new Map();
  for (const asset of assets) {
    if (asset.id && asset.account === account && !asset.xhs &&
        (asset.kind === 'upload' || asset.kind === 'generated')) {
      eligible.set(asset.id, asset);
    }
  }
  // The store supplies only the latest version per project, most recent first.
  for (const project of projects) {
    if (project.account !== account || project.status !== 'ready' || seenPosts.has(project.id)) continue;
    seenPosts.add(project.id);
    const title = text(project.noteTitle), caption = text(project.caption), images = [];
    const pages = project.pages || [];
    for (const [index, page] of pages.entries()) {
      const pic = eligible.get(page.imageId);
      if (!pic || seenImages.has(pic.id)) continue;
      seenImages.add(pic.id);
      images.push({ id: pic.id, account, width: pic.width, height: pic.height,
        look: pageLook(page, index, pages.length, pic.metrics) });
    }
    if (images.length || title || caption) rows.push({ id: project.id, account, title, caption, images });
  }
  return rows;
}
