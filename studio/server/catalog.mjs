import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { imageMetrics } from './skill-materials.mjs';

export const studioRoot = fileURLToPath(new URL('../', import.meta.url));
export const maxImageSize = 20 * 1024 * 1024;
const formats = { png: 'png', jpeg: 'jpg', webp: 'webp' };

export class StudioError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function check(condition, message, status) {
  if (!condition) throw new StudioError(message, status);
}

export function readJSON(file) {
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function urls(id) {
  return { url: '/api/images/' + id, thumb: '/api/thumbs/' + id };
}

function makeThumb(input) {
  return sharp(input, { limitInputPixels: 60_000_000, failOn: 'error' })
    .autoOrient().resize(540, 860, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 84 }).toBuffer();
}

export async function inspect(data) {
  check(Buffer.isBuffer(data) && data.length && data.length <= maxImageSize,
    '单张图片不能超过 20 MB');
  try {
    const meta = await sharp(data, { limitInputPixels: 60_000_000 }).metadata();
    if (!Object.hasOwn(formats, meta.format) || (meta.pages || 1) > 1 || meta.delay?.length) {
      throw new Error();
    }
    // Decoding guards against files with valid headers and truncated data.
    const thumb = await makeThumb(data);
    const { width, height } = meta.autoOrient ?? meta;
    return { width, height, thumb, extension: formats[meta.format] };
  } catch {
    throw new StudioError('请选择可正常打开的 PNG、JPEG 或 WebP 静态图片，最多 6000 万像素', 422);
  }
}

export function imageCatalog(db, dataDir, imported) {
  const originals = join(dataDir, 'images');
  const thumbs = join(dataDir, 'thumbs');
  for (const dir of [originals, thumbs]) mkdirSync(dir, { recursive: true });
  const paths = new Map();
  db.exec('CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, file TEXT NOT NULL, details TEXT NOT NULL)');
  for (const {id, file} of db.prepare('SELECT id, file FROM assets').all()) {
    check(/^[a-f0-9-]+$/.test(id) && /^[a-f0-9-]+\.(webp|png|jpg)$/.test(file), '素材索引无效');
    paths.set(id, join(originals, file));
  }
  const insert = db.prepare('INSERT INTO assets (id, file, details) VALUES (?, ?, ?)');
  const pending = new Map();
  function resolveImage(id) {
    if (typeof id === 'string' && id.startsWith('b-') && imported) return imported.resolveImage(id);
    check(paths.has(id), '找不到这张图片', 404);
    return paths.get(id);
  }
  function thumbnail(id) {
    const path = resolveImage(id);
    const dest = join(thumbs, id + '.webp');
    if (pending.has(id)) return pending.get(id);
    if (existsSync(dest)) return dest;
    const job = makeThumb(path).then(data => writeFile(dest, data))
      .then(() => dest).finally(() => pending.delete(id));
    pending.set(id, job);
    return job;
  }

  async function addAssets(files, details, onInsert) {
    const batch = [];
    const created = [];
    try {
      for (const { name, buffer } of files) {
        const { width, height, thumb, extension } = await inspect(buffer);
        const id = randomUUID();
        const file = id + '.' + extension;
        const asset = { id, name, ...urls(id), width, height, ...details };
        if (details.account && ['upload', 'generated'].includes(details.kind)) {
          asset.metrics = await imageMetrics(thumb);
        }
        if (details.xhs) asset.xhs = { ...details.xhs, page: batch.length + 1, total: files.length };
        const path = join(originals, file);
        const preview = join(thumbs, id + '.webp');
        await writeFile(path, buffer, { flag: 'wx' });
        created.push(path);
        await writeFile(preview, thumb, { flag: 'wx' });
        created.push(preview);
        batch.push({ id, file, asset, path });
      }
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const { id, file, asset } of batch) {
          insert.run(id, file, JSON.stringify(asset));
          onInsert?.(asset);
        }
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    } catch (e) {
      // Only remove the new, exclusively created files in this failed batch.
      await Promise.allSettled(created.map(file => unlink(file)));
      throw e;
    }
    for (const { id, path } of batch) paths.set(id, path);
    return batch.map(b => b.asset);
  }
  function listAssets() {
    return db.prepare('SELECT details FROM assets ORDER BY rowid DESC').all().map(r => JSON.parse(r.details));
  }
  function orderReferences(source, ids) {
    const positions = new Map(ids.map((id, i) => [id, i + 1]));
    const update = db.prepare('UPDATE assets SET details = ? WHERE id = ?');
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const asset of listAssets()) {
        if (!asset.xhs || asset.source !== source) continue;
        const order = positions.get(asset.xhs.noteId) ?? 11;
        if (asset.xhs.order === order) continue;
        asset.xhs.order = order;
        update.run(JSON.stringify(asset), asset.id);
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return { get posts() { return imported?.posts() ?? []; },
    listAssets, addAssets, resolveImage, thumbnail, orderReferences };
}
