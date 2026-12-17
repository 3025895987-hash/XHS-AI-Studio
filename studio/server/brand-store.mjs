import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { check, inspect } from './catalog.mjs';
import { validateAnalysis } from './brand-analysis.mjs';
import { profileURL } from './xhs-browser.mjs';
import { imageMetrics } from './skill-materials.mjs';
import { limit } from './xhs-sync.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

// Keep confirmed profiles separate from the in-progress import. Updating a profile
// never changes the image a previously saved project points to.
export function brandStore(db, dataDir) {
  const folder = join(dataDir, 'brand-images');
  mkdirSync(folder, {recursive: true});
  db.exec('CREATE TABLE IF NOT EXISTS imported_brands (account TEXT PRIMARY KEY, data TEXT NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS retired_images (id TEXT PRIMARY KEY, details TEXT NOT NULL)');
  const active = new Map(db.prepare('SELECT account, data FROM imported_brands').all()
    .map(row => [row.account, JSON.parse(row.data)]));

  function resolveImage(id) {
    check(/^b-[a-f0-9]{24}-\d{1,2}-[a-f0-9]{64}\.(jpg|png|webp)$/.test(id), '品牌图片编号无效', 404);
    const file = join(folder, id);
    check(existsSync(file), '品牌图片缺失，请重新导入', 404);
    return file;
  }

  async function prepare({name, url, posts}, analysis, signal) {
    const profile = profileURL(url);
    check(profile.startsWith('https://www.xiaohongshu.com/user/profile/'), '无法识别品牌主页');
    const account = 'xhs-' + profile.split('/').pop();
    check(typeof name === 'string' && name.trim() && name.length <= 120, '请检查品牌名称');
    check(Array.isArray(posts) && posts.length && posts.length <= limit, '请检查采集到的图文数量');
    const brand = {
      account, name: name.trim(), url: profile, ...validateAnalysis(analysis),
      updatedAt: new Date().toISOString(), posts: [],
    };
    const seen = new Set();
    for (const {noteId, title, caption, images} of posts) {
      check(typeof noteId === 'string' && /^[a-f0-9]{24}$/.test(noteId) && !seen.has(noteId) &&
        typeof title === 'string' && title.length <= 200 && typeof caption === 'string' && caption.length <= 10000 &&
        Array.isArray(images) && images.length && images.length <= 50, '笔记标题、配文或图片不完整');
      seen.add(noteId);
      const post = {id: account + '-' + noteId, account, noteId, title, caption, date: '', type: 'P', images: []};
      for (const [i, bytes] of images.entries()) {
        signal.throwIfAborted();
        const {width, height, extension, thumb} = await inspect(bytes);
        const hash = digest(bytes);
        const id = 'b-' + noteId + '-' + (i + 1) + '-' + hash + '.' + extension;
        const file = join(folder, id);
        if (!existsSync(file) || digest(readFileSync(file)) !== hash) await writeFile(file, bytes);
        await writeFile(join(dataDir, 'thumbs', id + '.webp'), thumb);
        post.images.push({
          id, account, width, height, metrics: await imageMetrics(thumb), name: title + ' · ' + (i + 1),
          url: '/api/images/' + id, thumb: '/api/thumbs/' + id,
        });
      }
      brand.posts.push(post);
    }
    return brand;
  }

  function activate(brand) {
    for (const post of brand.posts) for (const {id} of post.images) resolveImage(id);
    const previous = active.get(brand.account);
    const current = new Set(brand.posts.flatMap(post => post.images.map(pic => pic.id)));
    db.exec('BEGIN IMMEDIATE');
    try {
      // Older drafts may reference pictures that have left the current profile.
      // Keep only their display metadata, separate from the notes used for analysis.
      const keep = db.prepare('INSERT OR IGNORE INTO retired_images VALUES (?,?)');
      for (const post of previous?.posts ?? []) {
        for (const {id, account, width, height, url, thumb, name} of post.images) {
          if (!current.has(id)) keep.run(id, JSON.stringify({id, account, width, height, url, thumb, name}));
        }
      }
      const remove = db.prepare('DELETE FROM retired_images WHERE id=?');
      for (const id of current) remove.run(id);
      db.prepare('INSERT INTO imported_brands VALUES (?,?) ON CONFLICT(account) DO UPDATE SET data=excluded.data')
        .run(brand.account, JSON.stringify(brand));
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    active.set(brand.account, brand);
  }

  return {
    prepare, activate, resolveImage,
    retiredImages: () => db.prepare('SELECT details FROM retired_images').all().map(row => JSON.parse(row.details)),
    enabled: key => active.has(key),
    accounts: () => [...active.values()].map(({posts, ...brand}) => ({...brand, imported: true})),
    posts: () => [...active.values()].flatMap(brand => brand.posts),
  };
}
