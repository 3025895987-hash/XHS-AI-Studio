import { check, StudioError } from './catalog.mjs';
import { openXhs as browser, resolveProfile } from './xhs-browser.mjs';
import { downloadNote, limit } from './xhs-sync.mjs';

// A fresh read, independent of benchmark state. Never persist signed CDN URLs.
export async function collectBrand({
  url, signal, dataDir, progress = () => {}, openXhs = browser, fetchXhsImage, login = false,
}) {
  const posts = [];
  const seen = new Set();
  let session, name, images = 0, remaining = 256 * 1024 * 1024;
  const report = stage => progress({ stage, notes: posts.length, images });
  try {
    signal.throwIfAborted();
    report('正在解析小红书主页');
    const target = await resolveProfile(url, signal);
    signal.throwIfAborted();
    report('正在打开小红书主页');
    session = await openXhs({ dataDir, login, signal });
    for await (const note of session.notes(target, new Set(), report)) {
      signal.throwIfAborted();
      const { noteId, video } = note;
      check(/^[a-f0-9]{24}$/.test(noteId) && typeof video === 'boolean', '无法识别笔记类型');
      if (video || seen.has(noteId)) continue;
      seen.add(noteId);
      const author = note.author?.trim();
      check(author && author.length <= 120, '请检查小红书账号名称');
      name ??= author;
      check(name === author, '笔记作者与主页不一致，已停止收录');
      const { files, xhs, size } = await downloadNote(note, posts.length + 1, signal, report, fetchXhsImage, remaining);
      posts.push({ noteId, title: xhs.title, caption: xhs.caption, images: files.map(file => file.buffer) });
      remaining -= size;
      images += files.length;
      report('已采集 ' + posts.length + ' 篇图文');
      if (posts.length === limit) break;
    }
    signal.throwIfAborted();
    check(posts.length, '该主页没有可供学习的图文笔记');
    return { url: target, name, posts };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof StudioError) throw error;
    throw new StudioError('小红书连接中断，请检查网络和浏览器后重试');
  } finally {
    try { await session?.close(); } catch { /* browser already closed */ }
  }
}
