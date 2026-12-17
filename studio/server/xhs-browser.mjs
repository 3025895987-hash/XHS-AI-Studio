import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { check, StudioError } from './catalog.mjs';

const site = 'https://www.xiaohongshu.com';
const badLink = '请使用小红书账号主页链接';
const profile = /^\/user\/profile\/([a-f0-9]{24})\/?$/i;
const short = /^\/(?:[a-z]\/)?[a-z0-9]+\/?$/i;

export function profileURL(raw) {
  const link = URL.parse(raw);
  check(link && ['https:', 'http:'].includes(link.protocol) && !link.username && !link.password && !link.port, badLink);
  const match = link.pathname.match(profile);
  if (/^(www\.)?xiaohongshu\.com$/.test(link.hostname) && match) {
    return site + '/user/profile/' + match[1].toLowerCase();
  }
  check(/^(www\.)?xhslink\.com$/.test(link.hostname) && short.test(link.pathname), badLink);
  return 'https://xhslink.com' + link.pathname;
}

export async function resolveProfile(raw, signal) {
  let url = profileURL(raw);
  for (let i = 0; i < 3; i++) {
    if (url.startsWith(site + '/')) return url;
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) });
    await res.body?.cancel();
    check(res.status >= 300 && res.status < 400 && res.headers.has('location'), badLink);
    url = profileURL(new URL(res.headers.get('location'), url).href);
  }
  throw new StudioError(badLink);
}

function loginError(message = '小红书需要登录，请登录后继续同步') {
  return Object.assign(new StudioError(message), { needsLogin: true });
}

// Runs in the dedicated profile tab. Only return public card data, never signed page URLs.
export function readPage({ path, action, id }) {
  if (location.origin !== 'https://www.xiaohongshu.com') return { wait: true };
  const body = document.body?.innerText || '';
  if (/captcha|\/verify/.test(location.pathname) ||
    /安全验证|访问过于频繁|访问频繁|安全限制|操作频繁|请完成验证|访问链接异常|验证后继续|异常访问/.test(body))
    return { blocked: true };
  if (/\/login|website-login/.test(location.pathname) || document.querySelector('.login-container .qrcode, .login-modal') ||
    /登录即可查看|请先登录|扫码登录|登录后查看完整/.test(body)) return { login: true };
  if (/该笔记暂时无法浏览|笔记暂时无法展示|笔记已删除|用户不存在|账号已注销/.test(body)) return { missing: true };
  const root = document.querySelector('#noteContainer');
  if (action === 'detail' || action === 'back') {
    if (!root || ![path + '/' + id, '/explore/' + id].includes(location.pathname)) return { wait: true };
    const author = root.querySelector('.username')?.innerText?.trim();
    const authorPath = root.querySelector('a.username, .author-wrapper a')?.pathname;
    if (!author) return { wait: true };
    if (authorPath && authorPath !== path) return { mismatch: true };
    if (action === 'back') {
      history.back();
      return { back: true };
    }
    if (root.querySelector('video, .player-container video')) return { author, video: true };
    const slides = [...root.querySelectorAll('.swiper-slide:not(.swiper-slide-duplicate) .note-slider-img img')];
    const count = root.querySelector('.fraction')?.innerText?.match(/\/\s*(\d+)/);
    if (!slides.length || (count && Number(count[1]) !== slides.length)) return { wait: true };
    const rows = slides.map((img, index) => ({
      page: Number(img.closest('.swiper-slide').getAttribute('data-swiper-slide-index') ?? index),
      src: img.currentSrc || img.src,
    })).sort((a, b) => a.page - b.page);
    if (rows.some((r, i) => r.page !== i || !r.src.startsWith('https://'))) return { wait: true };
    return {
      author, video: false, images: rows.map(r => r.src),
      title: root.querySelector('#detail-title')?.innerText?.trim() || '',
      caption: root.querySelector('#detail-desc')?.innerText?.trim() || '',
    };
  }
  if (location.pathname !== path || root) return { wait: true };
  const author = document.querySelector('.user-name')?.innerText?.trim();
  if (!author) return { wait: true };
  const cards = [...document.querySelectorAll('section.note-item')];
  const list = [];
  for (const el of cards) {
    const a = el.querySelector('a.cover');
    if (!a || a.origin !== location.origin || !a.pathname.startsWith(path + '/')) continue;
    const noteId = a.pathname.slice(path.length + 1);
    if (!/^[a-f0-9]{24}$/.test(noteId) || !/^\d+$/.test(el.dataset.index)) continue;
    const video = !!el.querySelector('.play-icon, video');
    if (action === 'open' && noteId === id) {
      if (video) return { video: true };
      a.click();
      return { opened: true };
    }
    list.push({ noteId, video, index: Number(el.dataset.index), title: el.querySelector('a.title')?.innerText || '' });
  }
  if (action === 'scroll') window.scrollBy(0, Math.max(400, innerHeight * 0.75));
  const end = /没有更多|已经到底|到底啦|还没有发布|暂无笔记|还没有笔记/.test(body.slice(-150)) ||
    !!document.querySelector('.feeds-container + .end-container, .feeds-container + .end-text');
  return { author, list, end };
}

async function *scan(page, path, known, progress, signal, interactive) {
  const pause = ms => delay(ms, undefined, { signal });
  async function read(action, id) {
    signal.throwIfAborted();
    const data = await page.evaluate(readPage, { path, action, id });
    if (data?.blocked) throw Object.assign(new StudioError('小红书要求验证或限制了访问，已暂停同步。请在小红书确认后再试'), { blocked: true });
    if (data?.missing) throw new StudioError('这篇笔记或账号已无法查看，请检查小红书主页');
    if (data?.mismatch) throw new StudioError('笔记作者与主页不一致，已停止收录');
    return data || { wait: true };
  }
  async function ready(action, id) {
    const start = Date.now();
    let waiting = false;
    while (Date.now() - start < (waiting ? 180000 : 16000)) {
      const data = await read(action, id);
      if (data.login) {
        if (!interactive) throw loginError();
        if (!waiting) progress('请在弹出的窗口扫码登录小红书', 'login');
        waiting = true;
      } else if (!data.wait && (action !== 'feed' || data.list?.length || data.end)) {
        if (waiting) progress('登录成功，正在读取主页', 'running');
        return data;
      } else if (waiting && await page.evaluate(() => location.pathname === '/explore' || location.pathname === '/')) {
        await page.goto(site + path, { waitUntil: 'domcontentloaded' });
      }
      await pause(waiting ? 1100 : 420);
    }
    if (waiting) throw loginError('登录超时，请重新登录小红书');
    throw new StudioError(action === 'feed' ? '主页未加载完整，请检查账号或稍后重试' : '笔记图片未加载完整，请稍后重试');
  }
  let index = 0, scrolls = 0, stalled = 0, author, feed;
  while (scrolls < 100) {
    signal.throwIfAborted();
    // Cached cards and videos require no navigation. Use the same snapshot until the page changes.
    feed ??= await ready('feed');
    author ??= feed.author;
    check(feed.author === author, '主页发生变化，请重新同步');
    const card = feed.list.find(c => c.index === index);
    if (!card) {
      if (feed.list.some(c => c.index > index)) throw new StudioError('主页笔记顺序有缺失，请重新同步');
      if (feed.end) return;
      if (++stalled > 6) throw new StudioError('主页没有继续加载，请稍后重试');
      await read('scroll');
      feed = undefined;
      scrolls++;
      await pause(850);
      continue;
    }
    stalled = 0;
    index++;
    const id = card.noteId;
    if (card.video || known.has(id)) {
      yield card;
      continue;
    }
    progress('正在读取「' + (card.title || '图文笔记').slice(0, 45) + '」');
    const hit = await read('open', id);
    if (hit.login) throw loginError();
    if (hit.video) { yield { ...card, video: true }; continue; }
    check(hit.opened, '笔记位置发生变化，请重新同步');
    await pause(1250);
    const detail = await ready('detail', id);
    check(detail.author === author, '笔记作者与主页不一致，已停止收录');
    yield { ...card, ...detail, title: detail.title || card.title };
    const returned = await read('back', id);
    check(returned.back, '无法返回账号主页，请重新同步');
    feed = undefined;
    await pause(600);
  }
  throw new StudioError('暂时无法继续加载主页，请稍后重试');
}

export async function openXhs({ dataDir, login, signal }) {
  const userData = join(dataDir, 'xhs-browser');
  let context;
  async function isolated() {
    const { chromium } = await import('playwright');
    for (const channel of ['msedge', 'chrome', undefined]) {
      try {
        context = await chromium.launchPersistentContext(userData, {
          channel, headless: !login, locale: 'zh-CN', viewport: {width: 1360, height: 900}, timeout: 12000,
        });
        return context.pages()[0] || await context.newPage();
      } catch { /* try another installed browser */ }
    }
    throw new StudioError('无法启动同步窗口，请关闭旧的同步窗口后重试');
  }
  let page;
  async function close() {
    if (context) await context.close().catch(() => {});
    context = page = null;
  }
  return {
    close,
    async *notes(url, known, progress) {
      const target = await resolveProfile(url, signal);
      signal.throwIfAborted();
      page ??= await isolated();
      signal.throwIfAborted();
      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 25000 });
      yield* scan(page, new URL(target).pathname, known, progress, signal, login);
    },
  };
}
