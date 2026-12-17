import { randomUUID } from 'node:crypto';
import { brandColors, color, loadAccounts } from './accounts.mjs';
import { check } from './catalog.mjs';
import { aspectRatio, minEdge, maxEdge, ratios, validEdge } from '../shared/canvas.mjs';

export function text(value, limit, label, required = false) {
  check(typeof value === 'string' && value.length <= limit && (!required || value.trim()),
    label + (required ? '不能为空，' : '') + '最多 ' + limit + ' 个字符');
  return required ? value.trim() : value;
}

export function option(value, choices, label) {
  check(choices.includes(value), '请选择有效的' + label);
  return value;
}

export function pageCanvas({ ratio, size }) {
  if (size === undefined) return { ratio: option(ratio, ratios, '画幅') };
  check(validEdge(size?.width) && validEdge(size?.height),
    `宽度和高度需为 ${minEdge} 到 ${maxEdge} 之间的整数`);
  const { width, height } = size;
  return { ratio: aspectRatio(width, height), size: { width, height } };
}

function number(value, min, max) {
  check(Number.isFinite(value) && value >= min && value <= max,
    '排版参数应在 ' + min + ' 到 ' + max + ' 之间');
  return value;
}

function style(data) {
  return { colors: brandColors(data?.colors), rules: text(data.rules, 20000, '设计规则'),
    copySamples: text(data.copySamples ?? '', 4000, '配文范例') };
}

function benchmark(item) {
  const name = text(item?.name, 180, '对标名称', true);
  const platform = text(item.platform, 60, '平台', true);
  const raw = text(item.url, 4096, '链接', true);
  const parsed = URL.parse(raw);
  check(parsed && ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password,
    '请检查「' + name + '」的链接');
  // Keep hash routes and signed query strings intact. Plain anchors and UTM
  // campaign tags do not represent another account.
  if (!/^#!?\//.test(parsed.hash)) parsed.hash = '';
  if (parsed.pathname !== '/') parsed.pathname = parsed.pathname.replace(/\/$/, '');
  for (const key of [...parsed.searchParams.keys()]) {
    if (/^utm_/i.test(key)) parsed.searchParams.delete(key);
  }
  return { name, platform, url: parsed.href };
}

export function createStore(db, dataDir, resolveImage, imported) {
  const fixed = loadAccounts(dataDir);
  const accounts = () => fixed.concat(imported?.accounts() ?? []);
  const account = value => option(value, accounts().map(item => item.account), '账号');
  db.exec(`
    CREATE TABLE IF NOT EXISTS favorites (id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS benchmarks (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT UNIQUE NOT NULL, platform TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS brands (account TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS brand_benchmarks (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, platform TEXT NOT NULL,
      account TEXT NOT NULL, UNIQUE(account, url)
    );
    CREATE TABLE IF NOT EXISTS versions (
      id TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(id, revision)
    );
    CREATE TABLE IF NOT EXISTS generations (
      id TEXT PRIMARY KEY, pageKey TEXT NOT NULL, version INTEGER NOT NULL, summary TEXT NOT NULL,
      snapshot TEXT NOT NULL, UNIQUE(pageKey, version)
    );
  `);

  function image(id) {
    resolveImage(id);
    return id;
  }

  function favorites() {
    return db.prepare('SELECT id FROM favorites ORDER BY rowid DESC').all().map(r => r.id);
  }
  function setFavorite(id, active) {
    check(typeof active === 'boolean', '请选择收藏或取消收藏');
    if (active) db.prepare('INSERT OR IGNORE INTO favorites VALUES (?)').run(image(id));
    else db.prepare('DELETE FROM favorites WHERE id = ?').run(id);
    return favorites();
  }

  function benchmarks() {
    return db.prepare('SELECT * FROM benchmarks ORDER BY rowid DESC').all()
      .concat(db.prepare('SELECT * FROM brand_benchmarks ORDER BY rowid DESC').all()
        .filter(row => imported?.enabled(row.account)));
  }
  function addBenchmarks(items, owner) {
    check(Array.isArray(items) && items.length && items.length <= 1000, '一次可导入 1 到 1000 个对标');
    if (owner != null) account(owner);
    const scoped = !!owner && imported?.enabled(owner);
    const rows = items.map(benchmark);
    const insert = db.prepare(scoped
      ? 'INSERT INTO brand_benchmarks VALUES (?, ?, ?, ?, ?) ON CONFLICT(account,url) DO NOTHING'
      : 'INSERT INTO benchmarks VALUES (?, ?, ?, ?) ON CONFLICT(url) DO NOTHING');
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const {name, url, platform} of rows) insert.run(randomUUID(), name, url, platform, ...(scoped ? [owner] : []));
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return benchmarks();
  }
  function removeBenchmark(id) {
    db.prepare('DELETE FROM benchmarks WHERE id = ?').run(id);
    db.prepare('DELETE FROM brand_benchmarks WHERE id = ?').run(id);
    return benchmarks();
  }

  function brands() {
    return accounts().map(config => {
      const key = config.account;
      // The account label stays stable even when the editable brand name changes.
      const base = { ...config, label: config.name, rules: config.visualStyle ?? '', logoId: '', copySamples: '' };
      const manual = db.prepare('SELECT data FROM brands WHERE account = ?').get(key);
      return manual ? { ...base, ...JSON.parse(manual.data) } : base;
    });
  }
  function saveBrand(key, body) {
    check(account(key) === body?.account, '请选择相同的品牌账号');
    const brand = { account: key, name: text(body.name, 120, '品牌名称', true), ...style(body),
      logoId: body.logoId === '' ? '' : image(body.logoId) };
    db.prepare('INSERT OR REPLACE INTO brands VALUES (?, ?)').run(key, JSON.stringify(brand));
    return brands();
  }
  function resetBrand(key) {
    db.prepare('DELETE FROM brands WHERE account = ?').run(account(key));
    return brands();
  }

  function slide(s) {
    check(s && typeof s === 'object', '请检查页面设置');
    if (s.pageKey !== undefined) check(typeof s.pageKey === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(s.pageKey), '页面编号无效');
    if (s.blocks !== undefined) check(Array.isArray(s.blocks) && s.blocks.length <= 8, '画面信息最多 8 组');
    return {
      imageId: s.imageId === '' ? '' : image(s.imageId),
      ...(s.pageKey && { pageKey: s.pageKey }),
      ...pageCanvas(s),
      title: text(s.title, 500, '标题'), subtitle: text(s.subtitle, 500, '副标题'),
      ...(s.blocks && { blocks: s.blocks.map(block => ({
        label: text(block?.label, 24, '信息名称', true), text: text(block.text, 100, '画面信息'),
        color: color(block.color), fontSize: number(block.fontSize, 18, 160),
        align: option(block.align, ['left','center','right'], '对齐方式'),
        x: number(block.x, 0, 100), y: number(block.y, 0, 100),
      })) }),
      color: color(s.color), fontSize: number(s.fontSize, 24, 200),
      align: option(s.align, ['left','center','right'], '对齐方式'),
      x: number(s.x, 0, 100), y: number(s.y, 0, 100), shade: number(s.shade, 0, 85),
      zoom: number(s.zoom, 1, 3), offsetX: number(s.offsetX, 0, 100), offsetY: number(s.offsetY, 0, 100),
      brand: text(s.brand, 500, '品牌文字'), logoId: s.logoId === '' ? '' : image(s.logoId)
    };
  }
  function project(body) {
    check(Array.isArray(body?.pages) && body.pages.length >= 1 && body.pages.length <= 20,
      '每篇笔记可添加 1 到 20 页');
    return { title: text(body.title, 500, '项目名称'), account: account(body.account),
      ...(body.prompt !== undefined && { prompt: text(body.prompt, 2000, '创作提示词') }),
      ...(body.originalPrompt !== undefined && { originalPrompt: text(body.originalPrompt, 2000, '原始提示词') }),
      noteTitle: text(body.noteTitle === undefined ? body.title : body.noteTitle, 500, '笔记标题'),
      caption: text(body.caption, 20000, '正文'), status: option(body.status, ['draft','ready'], '状态'),
      pages: body.pages.map(slide) };
  }

  // Keep generation snapshots separate from manual revisions and final brand examples.
  // Called inside the asset transaction. The result is durable even if the tab was closed.
  function recordGeneration(asset, draft, at, poster, copy) {
    const original = draft.pages[at];
    const pageKey = original.pageKey || randomUUID();
    const { version } = db.prepare('SELECT COALESCE(MAX(version), 0) + 1 AS version FROM generations WHERE pageKey = ?').get(pageKey);
    const page = { ...original, ...poster, pageKey, imageId:asset.id, zoom:1, offsetX:50, offsetY:50 };
    if (poster && (original.logoId || original.brand)) {
      page.blocks = poster.blocks?.filter(item => item.label !== '品牌');
    }
    const snapshot = { ...draft, ...copy, status:'draft', pages:draft.pages.map((p,i) => i === at ? page : p) };
    const summary = { id:asset.id, version, at, slide:page, account:draft.account,
      title:snapshot.noteTitle || draft.title || asset.name, createdAt:new Date().toISOString() };
    db.prepare('INSERT INTO generations VALUES (?, ?, ?, ?, ?)')
      .run(asset.id, pageKey, version, JSON.stringify(summary), JSON.stringify(snapshot));
    return summary;
  }
  function generations() {
    return db.prepare('SELECT summary FROM generations ORDER BY rowid DESC').all().map(r => JSON.parse(r.summary));
  }
  function generation(id) {
    const row = db.prepare('SELECT snapshot, summary FROM generations WHERE id = ?').get(id);
    check(row, '找不到这版图文', 404);
    return { project: JSON.parse(row.snapshot), record: JSON.parse(row.summary) };
  }
  function readVersion(row) {
    const item = JSON.parse(row.data);
    // Before note titles were separate, the project name headed caption.txt.
    return { ...item, noteTitle: item.noteTitle ?? item.title };
  }
  function projects() {
    return db.prepare(`SELECT data FROM versions WHERE rowid IN
      (SELECT MAX(rowid) FROM versions GROUP BY id) ORDER BY rowid DESC`).all().map(readVersion);
  }
  function versions(id) {
    const rows = db.prepare('SELECT data FROM versions WHERE id = ? ORDER BY revision DESC').all(id);
    check(rows.length, '找不到这篇笔记', 404);
    return rows.map(readVersion);
  }
  function saveProject(body, id) {
    const draft = project(body);
    let revision = 1;
    if (id) {
      const current = db.prepare('SELECT MAX(revision) AS rev FROM versions WHERE id = ?').get(id).rev;
      check(current, '找不到这篇笔记', 404);
      check(current === body.revision, '已有更新的版本，请刷新后再保存', 409);
      revision = current + 1;
    }
    const saved = { ...draft, id: id || randomUUID(), updatedAt: new Date().toISOString(), revision };
    // Never overwrite another editor's work, including across two server processes.
    const result = db.prepare('INSERT OR IGNORE INTO versions VALUES (?, ?, ?)')
      .run(saved.id, revision, JSON.stringify(saved));
    check(result.changes, '已有更新的版本，请刷新后再保存', 409);
    return saved;
  }
  return { get accounts() { return accounts(); }, fixed, account, favorites, setFavorite, benchmarks, addBenchmarks, removeBenchmark,
    brands, saveBrand, resetBrand, project, projects, versions, saveProject, recordGeneration, generations, generation };
}
