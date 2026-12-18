import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { parseEnv } from 'node:util';
import sharp from 'sharp';
import { createEditorialApi } from './openai-editorial.mjs';
import { localKeys } from './local-keys.mjs';
import { check, maxImageSize, studioRoot, StudioError } from './catalog.mjs';
import { imageProviders } from '../shared/image-providers.mjs';

const apiNames = Object.keys(imageProviders).filter(name => name !== 'codex');
const arkFormat = /^(?:ark-|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$)/i;

// Pick only the named settings. Never load key files into the process environment.
function settings(directory, env) {
  function read(file) {
    try {
      return parseEnv(readFileSync(isAbsolute(file) ? file : join(directory, file), 'utf8'));
    } catch {
      return {};
    }
  }
  const shared = read('.env');
  const minimax = env.MINIMAX_API_KEY?.trim() || read('.env.minimax').MINIMAX_API_KEY?.trim()
    || shared.MINIMAX_API_KEY?.trim() || '';
  const seedream = env.ARK_API_KEY?.trim() || read('.env.seedream').ARK_API_KEY?.trim()
    || shared.ARK_API_KEY?.trim() || '';
  // An explicit server-side path lets multiple local installations share a single key.
  const keyFile = shared.OPENAI_ENV_FILE?.trim();
  const openai = env.OPENAI_API_KEY?.trim() || shared.OPENAI_API_KEY?.trim()
    || (keyFile && isAbsolute(keyFile) && !/^[\\/]{2}/.test(keyFile) && read(keyFile).OPENAI_API_KEY?.trim()) || '';
  return {
    keys: {
      minimax: minimax === openai || /^sk-proj-/i.test(minimax) || arkFormat.test(minimax) ? '' : minimax,
      seedream: arkFormat.test(seedream) ? seedream : '',
      openai: arkFormat.test(openai) || /^sk-api-/i.test(openai) ? '' : openai,
    },
    textModel: env.OPENAI_TEXT_MODEL?.trim() || shared.OPENAI_TEXT_MODEL?.trim(),
    openaiModel: env.OPENAI_IMAGE_MODEL?.trim() || shared.OPENAI_IMAGE_MODEL?.trim() || 'gpt-image-2',
  };
}

// Paths are resolved by the gallery. Encoding as PNG strips EXIF and GPS data.
async function referenceImage(path, provider, number, budget = maxImageSize) {
  check(typeof path === 'string' && isAbsolute(path), '请重新选择参考图');
  try {
    const { data, info } = await sharp(path, { limitInputPixels: 60_000_000, failOn: 'error' })
      .autoOrient().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true })
      .png().toBuffer({ resolveWithObject: true });
    const shorter = Math.min(info.width, info.height);
    const longer = Math.max(info.width, info.height);
    if (provider === 'minimax') {
      check(shorter >= 128 && longer <= shorter * 4, '图' + number + ' 的短边至少要有 128 像素，长边不能超过短边的 4 倍', 422);
    }
    if (provider === 'seedream') {
      check(shorter > 14 && longer <= shorter * 16, 'Seedream 参考图短边须大于 14 像素，长边不能超过短边的 16 倍', 422);
    }
    if (data.length <= budget) return data;
    // Leave room for PNG headers and scanlines even on incompressible RGBA images.
    const side = Math.floor(longer * Math.sqrt(budget * 0.95 / (info.width * info.height * 4)));
    const smaller = await sharp(data).resize(side, side, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
    check(smaller.length <= budget, '图' + number + ' 过大，请缩小图片后再试', 413);
    return smaller;
  } catch (error) {
    if (error instanceof StudioError) throw error;
    throw new StudioError('图' + number + ' 无法读取，请重新选择', 422);
  }
}

function imagePrompt(prompt, references) {
  return [
    '创作一张 3:4 竖版无字底图。',
    '总提示词：' + prompt.trim(),
    ...(references.length ? [
      '图号对应上传顺序。按总提示词和每张图指定的用途合成一张完整底图。参考排版时只借鉴布局、比例和留白。',
      ...references.map((ref, i) => '图' + (i + 1) + '：' + (ref.instruction || '按总提示词使用')),
    ] : []),
    '未指定构图或留白位置时，在画面上部留出干净背景。',
    '画面中不要出现文字、字母、数字、图标、标志、边框或水印。描述中的标题只用于理解主题。',
  ].join('\n');
}

async function imageRequest(provider, prompt, references, openaiModel, brief) {
  const params = { output_format: 'png', prompt: brief ?? imagePrompt(prompt, references) };
  if (provider === 'seedream') {
    const image = references.length ? await referenceImage(references[0].path, provider, 1) : null;
    return {
      url: 'https://ark.cn-beijing.volces.com/api/v3/images/generations',
      body: JSON.stringify({
        ...params, model: 'doubao-seedream-5-5-261028', size: '1344x1792', background: 'opaque',
        response_format: 'b64_json', watermark: false,
        image: image ? 'data:image/png;base64,' + image.toString('base64') : undefined,
      }),
    };
  }

  const miniMax = provider === 'minimax';
  const base = miniMax ? 'https://api.minimax.cn/v1/images/' : 'https://api.openai.com/v1/images/';
  const options = miniMax
    ? { model: 'MiniMax-H3-Image', aspect_ratio: '3:4', area: '2K', response_format: 'b64_json' }
    : { model: openaiModel, size: '1152x1536', quality: 'medium' };
  const payload = { ...params, ...options, n: 1 };
  if (!references.length) return { url: base + 'generations', body: JSON.stringify(payload) };

  const body = new FormData();
  for (const [field, value] of Object.entries(payload)) body.set(field, String(value));
  // Keep multipart order and reserve 1 MiB of MiniMax's 64 MiB limit for text and headers.
  let remaining = 63 * 1024 * 1024;
  for (const [i, ref] of references.entries()) {
    const budget = Math.floor(remaining / (references.length - i));
    const image = await referenceImage(ref.path, provider, i + 1, budget);
    remaining -= image.length;
    const name = references.length === 1 ? 'reference.png' : 'reference-' + (i + 1) + '.png';
    body.append('image[]', new Blob([image], { type: 'image/png' }), name);
  }
  return { url: base + 'edits', body };
}

function providerError(provider, status, code) {
  const vendor = imageProviders[provider].service;
  if (provider === 'openai' && ['credit_balance_exhausted', 'insufficient_quota', 'billing_hard_limit_reached'].includes(code)) {
    return new StudioError('OpenAI API 可用额度不足，请检查组织余额和用量上限', 402);
  }
  if (provider === 'seedream') {
    if (['AccountOverdueError', 'OperationDenied.ServiceOverdue'].includes(code)) status = 402;
    if (typeof code === 'string' && code.includes('SensitiveContentDetected')) {
      return new StudioError('未通过火山方舟内容审核，请修改描述或参考图', 422);
    }
  }
  if (provider === 'minimax') {
    if (String(code) === '1008') status = 402;
    if (status === 422 || ['1026', '1027'].includes(String(code))) {
      return new StudioError('未通过 MiniMax 内容审核，请修改描述或参考图', 422);
    }
  }
  if (status === 402) return new StudioError('请检查 ' + vendor + ' 账户余额和计费状态', 402);
  if ([401, 403, 404].includes(status)) return new StudioError('请检查 ' + vendor + ' 密钥和模型权限', 503);
  if (status === 429) return new StudioError('生图请求受限，请稍后重试或检查账户额度', 429);
  if (status === 400 || status === 422) return new StudioError('生图请求未通过，请检查描述和参考图', 422);
  return new StudioError(vendor + ' 未能生成图片，请先核对用量', 502);
}

async function readImage(response, provider) {
  const payload = await response.json().catch(error => {
    if (response.ok) throw error;
    return null;
  });
  const result = payload?.data?.[0];
  const error = payload?.error || result?.error;
  if (!response.ok || error) throw providerError(provider, response.status, error?.code);

  const data = result?.b64_json;
  check(typeof data === 'string' && data && data.length <= 4 * Math.ceil(maxImageSize / 3),
    '生图服务未返回可用图片', 502);
  const image = Buffer.from(data, 'base64');
  const meta = await sharp(image, { limitInputPixels: 60_000_000 }).metadata().catch(() => null);
  check(image.length <= maxImageSize && meta?.format === 'png', '生图服务返回了无效图片', 502);
  return image;
}

export function createImageApi({ directory = studioRoot, keyDir = join(directory, 'data', 'keys'),
  env = process.env, fetch = globalThis.fetch } = {}) {
  const local = localKeys(keyDir, () => settings(directory, env));
  function status() {
    const { keys } = local.resolve();
    return Object.fromEntries(apiNames.map(id => [id, Boolean(keys[id])]));
  }

  async function generate({ provider, prompt, references = [], brief }) {
    check(apiNames.includes(provider), '请选择生图模型');
    const { keys, openaiModel } = local.resolve();
    check(keys[provider], '请先配置 ' + imageProviders[provider].service + ' 密钥', 503);
    check(typeof prompt === 'string' && prompt.trim() && prompt.trim().length <= 2000, '请输入 1 至 2000 字的画面描述');
    check(Array.isArray(references) && references.length <= imageProviders[provider].limit, '请检查参考图数量');
    for (const ref of references) {
      check(ref && (ref.instruction === undefined || (typeof ref.instruction === 'string' && ref.instruction.length <= 200)),
        '请检查参考图用途');
    }

    const { url, body } = await imageRequest(provider, prompt, references, openaiModel, brief);
    const headers = { Authorization: 'Bearer ' + keys[provider] };
    if (typeof body === 'string') headers['Content-Type'] = 'application/json';
    const signal = AbortSignal.timeout(provider === 'minimax' ? 600_000 : 180_000);
    // Never repeat a chargeable request or pass raw service errors to the browser.
    try {
      const response = await fetch(url, { method: 'POST', headers, body, signal, redirect: 'error' });
      return await readImage(response, provider);
    } catch (error) {
      if (error instanceof StudioError) throw error;
      if (signal.aborted || error?.name === 'TimeoutError') throw new StudioError('生图等待超时，请先核对用量再重试', 504);
      throw new StudioError('未收到有效的生图结果，请检查网络和用量后重试', 502);
    }
  }
  const editorial = createEditorialApi({
    fetch,
    getSettings() {
      const { keys, textModel } = local.resolve();
      return { key:keys.openai, model:textModel };
    },
  });
  return { status, generate, editorial, keyManager:local.manager };
}
