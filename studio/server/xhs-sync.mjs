import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { check, maxImageSize, StudioError } from './catalog.mjs';
import { openXhs as browser, profileURL } from './xhs-browser.mjs';

export const limit = 10;
const imageError = '图片下载未完成，请稍后重新同步';
function verifyImageURL(raw) {
  const url = URL.parse(raw);
  check(url && url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.xhscdn\.com$/.test(url.hostname), '图片地址无法确认，已停止收录');
}

async function download(url, signal) {
  for (let i = 0; i < 2; i++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(22000)]), redirect: 'error',
        headers: { referer: 'https://www.xiaohongshu.com/' },
      });
      if (!res.ok || !res.headers.get('content-type')?.startsWith('image/') ||
          Number(res.headers.get('content-length')) > maxImageSize) {
        await res.body?.cancel();
        throw new StudioError(imageError);
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of res.body) {
        size += chunk.length;
        check(size <= maxImageSize, '单张图片超过 20 MB，未保存本篇图文');
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    } catch (e) {
      if (signal.aborted || e instanceof StudioError) throw e;
      if (i) throw new StudioError(imageError);
      await delay(1100, undefined, { signal });
    }
  }
}

// Both importers validate and download the complete gallery in display order.
export async function downloadNote(note, order, signal, progress, fetchXhsImage = download, remaining = Infinity) {
  const { noteId, images } = note;
  check(Array.isArray(images) && images.length && images.length <= 50, '未读到完整的笔记图片');
  images.forEach(verifyImageURL);
  const title = note.title?.trim().slice(0, 200) || note.caption?.split('\n')[0].slice(0, 60) || '无标题笔记';
  const xhs = { noteId, title, author: note.author.slice(0, 180), order,
    caption: (note.caption || '').slice(0, 10000) };
  const files = [];
  let size = 0;
  for (let i = 0; i < images.length; i += 2) {
    signal.throwIfAborted();
    progress('第 ' + order + ' 篇 · 正在下载图片 ' + (i + 1) + '/' + images.length);
    const pair = await Promise.all(images.slice(i, i + 2).map(url => fetchXhsImage(url, signal)));
    for (const buffer of pair) {
      check(Buffer.isBuffer(buffer) && buffer.length && buffer.length <= maxImageSize, imageError);
      size += buffer.length;
      check(size <= 180 * 1024 * 1024, '本篇图片总大小超过 180 MB');
      check(size <= remaining, '品牌图片总大小超过限制');
      files.push({ name: title + ' · ' + (files.length + 1), buffer });
    }
  }
  signal.throwIfAborted();
  return { files, xhs, size };
}

export function benchmarkSync({ gallery, store, dataDir, openXhs = browser, fetchXhsImage = download }) {
  let job = null;
  let controller;

  async function collect(session, account, row, signal) {
    const saved = new Map();
    for (const asset of gallery.listAssets()) {
      if (asset.kind === 'reference' && asset.source === account.url && asset.xhs) {
        saved.set(asset.xhs.noteId, asset.xhs.total);
      }
    }
    const progress = (stage, status = 'running') => Object.assign(row, { stage, status });
    const seen = new Set();
    const order = [];
    progress('正在打开小红书主页');
    for await (const note of session.notes(account.url, new Set(saved.keys()), progress)) {
      signal.throwIfAborted();
      const { noteId, video } = note;
      check(/^[a-f0-9]{24}$/.test(noteId) && typeof video === 'boolean', '无法识别笔记类型');
      if (seen.has(noteId)) continue;
      seen.add(noteId);
      if (video) { row.videos++; continue; }
      if (saved.has(noteId)) {
        row.images += saved.get(noteId);
      } else {
        const { files, xhs } = await downloadNote(note, row.notes + 1, signal, progress, fetchXhsImage);
        progress('正在收录「' + xhs.title.slice(0, 45) + '」');
        await gallery.addAssets(files, { kind: 'reference', source: account.url, xhs });
        row.added += files.length;
        row.images += files.length;
      }
      order.push(noteId);
      row.notes++;
      if (row.notes === limit) break;
      progress('已收录 ' + row.notes + ' 篇，正在读取主页');
    }
    signal.throwIfAborted();
    gallery.orderReferences(account.url, order);
    progress('同步完成', 'done');
  }

  async function run(accounts, login, signal) {
    let session;
    try {
      for (const [i, account] of accounts.entries()) {
        if (signal.aborted) break;
        const row = job.rows[i];
        try {
          Object.assign(row, { status: 'running', stage: '正在连接小红书' });
          session ??= await openXhs({ dataDir, login, signal });
          await collect(session, account, row, signal);
        } catch (e) {
          if (signal.aborted) break;
          const error = e instanceof StudioError ? e.message : '小红书连接中断，请检查网络和浏览器后重试';
          Object.assign(row, { status: 'failed', stage: '未完成', error, needsLogin: !!e.needsLogin });
          if (e.needsLogin || e.blocked) break;
        }
      }
    } finally {
      try { await session?.close(); } catch { /* browser already closed */ }
      for (const row of job.rows) {
        if (!['done', 'failed'].includes(row.status)) Object.assign(row, { status: 'stopped', stage: '已停止' });
      }
      job.status = signal.aborted ? 'stopped' : 'done';
    }
  }

  function start({ ids, login = false } = {}) {
    check(job?.status !== 'running', '已有同步任务正在进行', 409);
    check(Array.isArray(ids) && ids.length && ids.length <= 1000 && typeof login === 'boolean', '请选择要同步的账号');
    const byId = new Map(store.benchmarks().map(account => [account.id, account]));
    const accounts = [...new Set(ids)].map(id => {
      const account = byId.get(id);
      check(account, '未找到对标账号', 404);
      profileURL(account.url);
      return account;
    });
    controller = new AbortController();
    job = { id: randomUUID(), status: 'running', rows: accounts.map(({ id, name }) => ({
      id, name, status: 'queued', stage: '等待同步', notes: 0, images: 0, videos: 0, added: 0,
    })) };
    void run(accounts, login, controller.signal);
    return job;
  }
  function stop(id) {
    check(job && id === job.id, '未找到同步任务', 404);
    controller.abort();
    return job;
  }
  return { current: () => job, start, stop };
}
