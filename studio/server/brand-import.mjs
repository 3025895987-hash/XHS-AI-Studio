import { randomUUID } from 'node:crypto';
import { check, StudioError } from './catalog.mjs';
import { profileURL } from './xhs-browser.mjs';
import { collectBrand as collect } from './brand-collect.mjs';
import { analyzeBrand as analyze } from './brand-analysis.mjs';

function parseShare(input) {
  check(typeof input === 'string' && input.length <= 5000, '请粘贴小红书主页链接或分享口令');
  const links = input.replaceAll('\\:', ':').match(/https?:\/\/[^\s，。！、；）】」<>“”]+/gi);
  check(links?.length === 1, '请一次粘贴一个小红书主页链接或分享口令');
  return profileURL(links[0].replace(/[.,;!)]*$/, '')).replace(/\/$/, '');
}

export function brandImports(api, {
  brands, store, dataDir, openXhs, fetchXhsImage, sync, isBusy,
  collectBrand = collect, analyzeBrand = analyze, analyzeWithApi, apiReady,
}) {
  let current, controller, preview;
  const running = () => current?.status === 'running';

  async function run(job, url, login, signal) {
    try {
      const data = await collectBrand({
        url, login, dataDir, openXhs, fetchXhsImage,
        signal: AbortSignal.any([signal, AbortSignal.timeout(login ? 420000 : 240000)]),
        progress: ({stage, notes, images}) => Object.assign(job, {stage, notes, images}),
      });
      signal.throwIfAborted();
      job.notes = data.posts.length;
      job.images = data.posts.reduce((sum, post) => sum + post.images.length, 0);
      job.stage = '正在分析品牌风格';
      const analyzeProfile = job.provider === 'openai' ? analyzeWithApi : analyzeBrand;
      const analysis = await analyzeProfile({...data, signal, progress: stage => { job.stage = stage; }});
      signal.throwIfAborted();
      job.stage = '正在整理品牌图文';
      const brand = await brands.prepare(data, analysis, signal);
      signal.throwIfAborted();
      const {account, name, url: profile, updatedAt, industry, positioning, colors, visualStyle, copyStyle} = brand;
      preview = brand;
      job.result = {
        account, name, url: profile, updatedAt, industry, positioning, colors, visualStyle, copyStyle,
        notes: job.notes, images: job.images, cover: brand.posts[0].images[0].thumb,
      };
      Object.assign(job, {status: 'done', stage: '品牌档案已就绪'});
    } catch (err) {
      if (signal.aborted) {
        Object.assign(job, {status: 'stopped', stage: '导入已停止'});
        return;
      }
      if (err?.needsLogin) job.needsLogin = true;
      const error = err instanceof StudioError ? err.message :
        err?.name === 'TimeoutError' ? '采集超时，请检查网络后重试' : '品牌导入未完成，请稍后重试';
      Object.assign(job, {status: 'failed', stage: '导入未完成', error});
    }
  }

  const path = '/brand-import';
  api.post(path, (req, res) => {
    check(req.is('application/json'), '请提交品牌主页', 415);
    check(!running(), '已有品牌正在导入', 409);
    check(!isBusy() && sync.current()?.status !== 'running', '其他任务正在进行，请稍后重试', 409);
    const {input, login = false, provider = 'codex'} = req.body ?? {};
    check(typeof login === 'boolean', '登录选项有误');
    check(Object.keys(req.body ?? {}).every(key => ['input', 'login', 'provider'].includes(key)), '请检查导入选项');
    check(provider === 'codex' || provider === 'openai', '请选择品牌分析方式');
    const url = parseShare(input);
    if (provider === 'openai') {
      check(typeof analyzeWithApi === 'function' && apiReady?.() === true, '请先在本机配置 OPENAI_API_KEY', 503);
    }
    controller = new AbortController();
    preview = undefined;
    current = {id: randomUUID(), provider, status: 'running', stage: '准备采集主页', notes: 0, images: 0};
    void run(current, url, login, controller.signal);
    res.status(202).json({job: current});
  });
  api.get(path + '/jobs/:id', (req, res) => {
    res.json({job: current?.id === req.params.id ? current : null});
  });
  api.post(path + '/stop', (req, res) => {
    check(running() && req.body?.id === current.id, '这次导入已经结束', 409);
    current.stage = '正在停止导入';
    controller.abort();
    res.json({job: current});
  });
  api.post(path + '/activate', (req, res) => {
    check(current && ['done', 'activated'].includes(current.status) && req.body?.id === current.id,
      '请重新导入要启用的品牌档案', 409);
    const account = current.result.account;
    if (current.status === 'activated') return res.json({account});
    check(!store.fixed.some(a => a.account === account), '该账号编号已用于现有品牌', 409);
    brands.activate(preview);
    current.status = 'activated';
    preview = undefined;
    res.json({account});
  });
  return {running};
}
