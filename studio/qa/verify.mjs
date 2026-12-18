// Offline integration test. Build the client first, then run npm run qa from studio/.
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { join, resolve } from 'node:path'
import { readPsd } from 'ag-psd'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { StudioError } from '../server/catalog.mjs'

const tmp = resolve(import.meta.dirname, '../tmp')
mkdirSync(tmp, { recursive: true })
const out = mkdtempSync(join(tmp, 'qa-'))
console.log('Offline test artifacts', out)
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const laptop = { width: 1440, height: 960 }
const phone = { width: 390, height: 844 }
const page = await browser.newPage({ viewport: laptop, locale: 'zh-CN', serviceWorkers: 'block' })
page.setDefaultTimeout(15000)
const errors = []
const calls = []
const copyCalls = []
const apiCalls = []
const configured = { minimax: false, seedream: false, openai: false }
let codexAvailable = true
const generatedNote = {
  noteTitle: '周末双打，谁来接下一球？',
  caption:
    '一人守在网前，一人守住底线。\n\n周末来试试双打，和搭档多打几个来回吧。\n\n#张家港网球 #网球双打',
}
const generatedPoster = {
  title: '双打体验课', subtitle: '周末上场', x: 8, y: 11, align: 'left', fontSize: 96,
  color: '#fff4cf', shade: 20,
  blocks: [{ label: '活动主题', text: '带上搭档', x: 8, y: 76, align: 'left', color: '#ffffff', fontSize: 48 }],
}
const editedNote = {
  noteTitle: '周末，和搭档约一场双打',
  caption: '一起守住这半场 🎾\n\n你喜欢站在网前，还是底线？\n\n#双打体验课 #张家港网球',
}
let importCount = 0
let mockOutput
let finish

// Fail closed if a change to dependency injection ever tries to start an actual CLI or use an API.
const blocked = () => {
  errors.push('A subprocess or external fetch was attempted by the test server')
  throw new Error(errors.at(-1))
}
for (const key of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'])
  childProcess[key] = blocked
syncBuiltinESMExports()
globalThis.fetch = blocked
const { createStudio } = await import('../server/index.mjs')
const { app, db } = createStudio({
  dataDir: join(out, 'data'),
  imageApi: {
    status: () => ({ ...configured }),
    async generate(input) {
      apiCalls.push(input)
      return mockOutput
    },
  },
  async collectBrand({ url }) {
    if (++importCount === 1) throw new StudioError('小红书连接中断，请检查网络和浏览器后重试')
    return {
      name: '测试工作室', url,
      posts: [{ noteId: '1'.repeat(24), title: 'Studio 体验课', caption: '周末见。', images: [mockOutput] }],
    }
  },
  async analyzeBrand() {
    return {
      industry: '运动', positioning: '运动课程', visualStyle: '纯色', copyStyle: '短句',
      colors: ['#48643C'], imageSkill: '画面主体居中。', copySkill: '写明课程安排。',
    }
  },
  codex: {
    status: async () => ({ codex: codexAvailable, message: codexAvailable ? '' : '请登录 Codex' }),
    async generate(input, progress) {
      calls.push(input)
      progress('Codex 正在生成底图')
      await new Promise((resolve) => {
        finish = resolve
      })
      if (calls.length === 1) throw new StudioError('生成中断，请重试', 422)
      return { buffer: mockOutput, copy: generatedNote, poster: generatedPoster }
    },
    async writeCopy(input) {
      copyCalls.push(input)
      return { noteTitle: '搭档，球场见', caption: '周末去打网球吧。\n\n#网球双打' }
    },
  },
})
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
await page.route('**/*', (route) => {
  if (new URL(route.request().url()).origin === origin) return route.continue()
  errors.push('Unexpected external browser request')
  return route.abort()
})
page.on('pageerror', (e) => errors.push(e.message))
page.on('response', (r) => {
  if (new URL(r.url()).pathname === '/api/recommend')
    errors.push('Unexpected automatic photo selection')
  if (r.status() >= 400) errors.push(new URL(r.url()).pathname + ' ' + r.status())
})
const find = (selector) => page.locator(selector)
const field = (name) => page.getByLabel(name, { exact: true }).first()
const button = (name) => page.getByRole('button', { name, exact: true }).first()
const click = (name) => button(name).click()
const readNote = async () => ({
  noteTitle: await field('笔记标题').inputValue(),
  caption: await field('笔记配文').inputValue(),
})
async function editNote({ noteTitle, caption }) {
  await field('笔记标题').fill(noteTitle)
  await field('笔记配文').fill(caption)
}
const thumbs = find('.ref-thumb')
const pages = find('.strip .art')
const desktopPrompt = find('#prompt-top')
const mobilePrompt = find('#prompt-bottom')
const dialogPrompt = find('#prompt-dialog')
const restorePrompt = (place) =>
  find('.brief-' + place).getByRole('button', { name: '恢复原文', exact: true })
const ids = (locator) =>
  locator
    .locator('img')
    .evaluateAll((imgs) => imgs.map((img) => img.getAttribute('src').split('/').at(-1)))
const get = async (path) => {
  const response = await page.request.get(origin + '/api/' + path, { maxRedirects: 0 })
  assert.equal(response.status(), 200, path)
  return response
}
const library = async () => (await get('library')).json()
const photo = async (id) => (await get('images/' + id)).body()
async function snap(name) {
  await page.mouse.move(1, 1)
  await find('.toast').waitFor({ state: 'hidden' })
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all(
      [...document.images]
        .filter((image) => {
          const r = image.getBoundingClientRect()
          return (
            image.src &&
            r.width &&
            r.height &&
            r.top < innerHeight &&
            r.bottom > 0 &&
            r.left < innerWidth &&
            r.right > 0
          )
        })
        .map((image) => image.decode()),
    )
  })
  await page.screenshot({ path: join(out, name + '.jpg'), quality: 92, animations: 'disabled' })
  console.log(name)
  assert.ok(
    await page.evaluate(() =>
      [...document.querySelectorAll('dialog[open]')].every(
        (d) => d.scrollWidth <= d.clientWidth + 1 && d.getBoundingClientRect().width <= innerWidth,
      ),
    ),
    'Dialog overflow: ' + name,
  )
}

try {
  const fixture = async i => ({
    name: '网球参考-' + i + '.webp',
    mimeType: 'image/webp',
    buffer: await sharp({
      create: { width: 480, height: 640, channels: 3, background: { r: 18 * i, g: 100, b: 60 } },
    }).webp().toBuffer(),
  })
  const files = await Promise.all([0, 1, 2].map(fixture))
  mockOutput = await sharp((await fixture(4)).buffer).png().toBuffer()
  await page.goto(origin)
  await find('.hero').waitFor()
  assert.deepEqual((await library()).posts, [])
  await snap('01-home')
  await click('新增品牌')
  await find('.brand-input textarea').waitFor()
  assert.ok(await button('导入品牌').isDisabled())
  assert.equal(await find('.brand-import input[type=file]').count(), 0)
  await snap('01-import')
  await page.setViewportSize(phone)
  await snap('01-import-mobile')
  await page.setViewportSize(laptop)
  await find('.brand-input textarea').fill('https://www.xiaohongshu.com/user/profile/' + 'a'.repeat(24))
  await click('导入品牌')
  await button('重新导入').waitFor()
  assert.match(await find('.brand-issue').innerText(), /连接中断/)
  assert.deepEqual((await library()).posts, [])
  await snap('01-import-error')
  await click('重新导入')
  await button('启用并进入创作台').waitFor()
  assert.equal(importCount, 2)
  assert.deepEqual((await library()).posts, [])
  await click('启用并进入创作台')
  await button('AI 创作').waitFor()
  const initial = await library()
  assert.equal(initial.posts.length, 1)
  assert.equal(await field('创作账号').inputValue(), initial.posts[0].account)
  await click('AI 创作')
  await find('.ai-dialog').waitFor()
  await click('关闭')
  const matching = initial.posts.filter((p) => p.title.includes('体验'))
  assert.equal(matching.length, 1)
  {
    await field('搜索原笔记标题').fill(' 体验 ')
    const wanted = matching.flatMap((p) => p.images.map((img) => img.id))
    while (await find('.sources .show-more').count()) await click('更多图片')
    assert.deepEqual((await ids(find('.sources .source-grid'))).sort(), wanted.sort())
    assert.equal(await find('.source-post h4 mark').count(), matching.length)
    assert.deepEqual(await ids(pages), [], 'A search must not fill the canvas')
    await snap('02-search')
    await page.setViewportSize(phone)
    await click('素材')
    await snap('02-phone-search')
    const mobilePick = find('.sources .source-grid .hit').first()
    const mobileImage = (await ids(mobilePick))[0]
    await mobilePick.click()
    await find('.sources').waitFor({ state: 'hidden' })
    assert.equal((await find('.preview-original').getAttribute('src')).split('/').at(-1), mobileImage)
    assert.deepEqual(await ids(pages), [])
    await snap('02-phone-preview')
    await click('用作底图')
    assert.deepEqual(await ids(find('.paper')), [mobileImage])
    await click('撤销')
    assert.deepEqual(await ids(pages), [])
    await page.setViewportSize(laptop)
    await field('搜索原笔记标题').fill('不存在的笔记标题123456789')
    assert.deepEqual(await ids(find('.sources .source-grid')), [])
    await click('清空素材搜索')
    await field('搜索原笔记标题').fill('studio')
    while (await find('.sources .show-more').count()) await click('更多图片')
    assert.deepEqual(
      (await ids(find('.sources .source-grid'))).sort(),
      initial.posts
        .filter((post) => post.title.toLowerCase().includes('studio'))
        .flatMap((post) => post.images.map((pic) => pic.id))
        .sort(),
    )
    await field('搜索原笔记标题').fill('体验')
    await click('综合搜索')
    assert.equal(await field('搜索素材').inputValue(), '体验')
    await click('笔记标题')
  }
  await desktopPrompt.fill('新一轮体验课')
  await click('返回工作台')
  await click('放弃修改')
  await field('创作账号').selectOption('union')
  for (let i = 5; i <= 10; i++) {
    const result = await page.request.post(origin + '/api/assets', {
      multipart: { files: await fixture(i), account: 'hub' },
    })
    assert.equal(result.status(), 201)
  }
  await page.reload()
  await find('.hero').waitFor()
  await click('开始创作')
  await find('.editor').waitFor()
  assert.equal(await pages.count(), 1)
  assert.deepEqual(await ids(pages), [])
  assert.equal(await desktopPrompt.inputValue(), '')
  await desktopPrompt.fill('从空白画布开始')
  assert.equal(await restorePrompt('top').count(), 0)
  await click('标题与配文')
  await editNote(editedNote)
  await click('返回工作台')
  await click('放弃修改')
  assert.deepEqual((await library()).projects, [])
  await find('.hero input[type=file]').setInputFiles(files.slice(0, 2))
  await find('.attachment').waitFor()
  const longPrompt = '训练营和团赛海报。\n' + '保留网球场边线，标题不要遮挡人物。'.repeat(8)
  await field('图文主题').fill(longPrompt)
  await field('页数').selectOption('3')
  await click('开始创作')
  await find('.editor').waitFor()
  assert.equal(await desktopPrompt.inputValue(), longPrompt)
  assert.equal(await field('作品名称').inputValue(), '')
  assert.equal(await pages.count(), 3)
  assert.equal((await ids(pages)).length, 2, 'Only explicit attachments should be placed')
  await click('返回工作台')
  await click('放弃修改')
  await field('创作账号').selectOption('hub')
  const originalPrompt = '周末双打体验课'
  await field('图文主题').fill(originalPrompt)
  await field('画幅').selectOption('9:16')
  await field('页数').selectOption('3')
  await click('开始创作')
  await find('.editor').waitFor()
  const originalPages = await ids(pages)
  assert.equal(await pages.count(), 3)
  assert.deepEqual(originalPages, [])
  assert.equal(await field('作品名称').inputValue(), '')
  await find('#prompt-top:focus').waitFor()
  assert.equal(await desktopPrompt.inputValue(), originalPrompt)
  assert.ok(await desktopPrompt.evaluate(
    el => el.selectionStart === el.value.length && el.selectionEnd === el.value.length,
  ))
  assert.equal(await restorePrompt('top').count(), 0)
  assert.equal(await field('当前页画幅').inputValue(), '9:16')
  assert.equal(await find('.paper .art').innerText(), '')
  await snap('02-blank')
  const expanded = originalPrompt + '，下午团赛。'
  await desktopPrompt.fill(expanded)
  await field('作品名称').fill('周末双打体验课')
  assert.equal(await desktopPrompt.inputValue(), expanded)
  await snap('02-prompt-edited')
  await restorePrompt('top').click()
  assert.equal(await desktopPrompt.inputValue(), originalPrompt)
  assert.equal(await restorePrompt('top').count(), 0)
  await click('撤销')
  assert.equal(await desktopPrompt.inputValue(), expanded)
  await click('重做')
  assert.equal(await desktopPrompt.inputValue(), originalPrompt)
  assert.equal(await field('作品名称').inputValue(), '周末双打体验课')
  await click('保存')
  await find('.ed-title .hint').filter({ hasText: 'V1' }).waitFor()
  const blank = (await library()).projects[0]
  assert.equal(blank.prompt, originalPrompt)
  assert.equal(blank.originalPrompt, originalPrompt)
  assert.equal(blank.noteTitle, '')
  assert.equal(blank.caption, '')
  assert.deepEqual(
    blank.pages.map((p) => [p.imageId, p.title, p.brand, p.logoId, p.shade, p.ratio]),
    Array(3).fill(['', '', '', '', 0, '9:16']),
  )
  await page.reload()
  await find('.nav nav')
    .getByRole('button', { name: /我的作品/ })
    .click()
  await find('.project').first().click()
  await find('.editor').waitFor()
  assert.deepEqual(await ids(pages), [])
  assert.equal(await pages.count(), 3)
  assert.equal(await desktopPrompt.inputValue(), originalPrompt)
  await page.setViewportSize(phone)
  await mobilePrompt.waitFor()
  assert.equal(await desktopPrompt.isVisible(), false)
  await mobilePrompt.fill('春节网球大战')
  await snap('02-phone-prompt')
  await click('AI 生成图文')
  assert.equal(await dialogPrompt.inputValue(), '春节网球大战')
  await dialogPrompt.fill('')
  assert.ok(await button('生成并应用').isDisabled())
  await restorePrompt('dialog').click()
  assert.equal(await dialogPrompt.inputValue(), originalPrompt)
  assert.equal(await restorePrompt('dialog').count(), 0)
  await dialogPrompt.fill(expanded)
  await click('关闭')
  assert.equal(await mobilePrompt.inputValue(), expanded)
  await click('返回工作台')
  await click('继续编辑')
  assert.equal(await mobilePrompt.inputValue(), expanded)
  await restorePrompt('bottom').click()
  assert.equal(await mobilePrompt.inputValue(), originalPrompt)
  await page.setViewportSize(laptop)
  assert.equal(await desktopPrompt.inputValue(), originalPrompt)
  assert.ok(await button('保存').isDisabled())
  await field('当前页画幅').selectOption('3:4')
  const tiles = find('.sources .source-grid .hit')
  const selected = tiles.first()
  const chosen = (await ids(selected))[0]
  await selected.click()
  await click('用作底图')
  assert.deepEqual(await ids(find('.paper')), [chosen])
  assert.deepEqual(await ids(pages), [chosen])
  await snap('02-chosen')
  await click('新增一页')
  assert.equal(await pages.count(), 4)
  assert.deepEqual(await ids(find('.paper')), [])
  await click('撤销')
  await click('AI 生成图文')
  await find('.ai-submit button:enabled').waitFor()
  const provider = field('生图方式')
  assert.equal(await provider.inputValue(), 'codex')
  assert.deepEqual(await provider.locator('option').evaluateAll(items => items.map(item => item.value)),
    ['codex', 'minimax', 'seedream', 'openai'])
  assert.doesNotMatch(
    await find('.ai-dialog').innerText(),
    /自动应用品牌规范|插入构图参考|团队共享|体验码/,
  )
  assert.equal(await find('.brief-dialog + .ai-refs').count(), 1)
  assert.equal(await find('.image-status').isVisible(), false)
  await click('当前底图')
  assert.deepEqual(await ids(thumbs), [chosen])
  await click('清空')
  await click('关闭')
  await click('移除底图')
  assert.deepEqual(await ids(pages), [])
  await click('撤销')
  assert.deepEqual(await ids(pages), [chosen])
  await click('重做')
  assert.deepEqual(await ids(pages), [])
  await click('AI 生成图文')
  assert.equal(await button('当前底图').count(), 0)
  assert.equal(await button('完整初稿').getAttribute('aria-pressed'), 'true')
  await click('无字底图')
  assert.equal(await button('无字底图').getAttribute('aria-pressed'), 'true')
  await click('完整初稿')
  assert.equal(await field('画面描述').inputValue(), '周末双打体验课')
  await snap('02-blank-ai')
  for (const [name, key] of Object.entries({minimax:'MINIMAX_API_KEY', seedream:'ARK_API_KEY', openai:'OPENAI_API_KEY'})) {
    await provider.selectOption(name)
    await button('重新检测').waitFor()
    assert.ok((await find('.image-status').innerText()).includes(key))
    assert.equal(await button('生成并应用').count(), 0)
    assert.equal(await button('完整初稿').count(), 0)
  }
  await snap('02-key-required')
  configured.openai = true
  await click('重新检测')
  await find('.ai-submit button.primary:enabled').waitFor()
  assert.equal(await provider.inputValue(), 'openai')
  assert.equal(apiCalls.length, 0)
  await provider.selectOption('codex')
  assert.equal(await button('完整初稿').getAttribute('aria-pressed'), 'true')
  const prompt = '周末双打体验课，参考图 1 的排版、图 2 的构图和图 3 的人物配色。左上留白。'
  await field('画面描述').fill(prompt)
  const upload = find('.ai-refs input[type=file][multiple]')
  const response = page.waitForResponse(origin + '/api/assets')
  await upload.setInputFiles(files)
  const [poster, pair, court] = (await (await response).json()).assets.map((a) => a.id)
  await thumbs.nth(2).waitFor()
  const notes = ['为左上标题留白', '球网横贯画面，保留树影', '两位搭档轻碰球拍，沿用墨绿和白色']
  async function describe(i, roles, note) {
    await thumbs.nth(i).click()
    for (const role of roles) await click(role)
    await field('参考要求').fill(note)
  }
  await describe(0, ['排版'], notes[0])
  await describe(2, ['构图'], notes[1])
  await describe(1, ['人物', '配色'], notes[2])
  await click('前移')
  assert.deepEqual(await ids(thumbs), [pair, poster, court])
  await click('后移')
  await click('后移')
  const three = [poster, court, pair]
  assert.deepEqual(await ids(thumbs), three)
  await provider.selectOption('openai')
  await find('.ai-end [role=alert]').filter({ hasText: '最多 1 张' }).waitFor()
  assert.ok(await button('生成并应用').isDisabled())
  assert.deepEqual(await ids(thumbs), three)
  await provider.selectOption('codex')
  assert.deepEqual(await ids(thumbs), three)
  assert.equal(await field('参考要求').inputValue(), notes[2])
  assert.equal(await button('配色').getAttribute('aria-pressed'), 'true')
  await click('关闭')
  assert.equal(await desktopPrompt.inputValue(), prompt)
  await click('AI 生成图文')
  await thumbs.nth(2).click()
  assert.equal(await field('画面描述').inputValue(), prompt)
  await snap('03-three')
  await page.setViewportSize(phone)
  await snap('04-phone')
  await page.setViewportSize(laptop)
  const assetCount = (await library()).assets.length
  await upload.setInputFiles([...files, ...files, files[0]])
  await find('.ai-end [role=alert]').filter({ hasText: '最多 9 张' }).waitFor()
  assert.equal((await library()).assets.length, assetCount)
  await click('素材库选图')
  const picks = find('.ref-gallery .gallery-pick')
  await picks.first().waitFor()
  const all = await ids(picks)
  for (const id of three) assert.ok(await picks.nth(all.indexOf(id)).isDisabled())
  const more = all.filter((id) => !three.includes(id) && !originalPages.includes(id)).slice(0, 6)
  assert.equal(more.length, 6)
  await picks.nth(all.indexOf(more[0])).click()
  await page.keyboard.press('Escape')
  await find('.ref-gallery').waitFor({ state: 'hidden' })
  assert.deepEqual(await ids(thumbs), three)
  await click('素材库选图')
  for (const id of more) await picks.nth(all.indexOf(id)).click()
  await snap('05-gallery')
  await click('添加 6 张')
  const nine = [...three, ...more]
  assert.deepEqual(await ids(thumbs), nine)
  for (const name of ['素材库选图', '上传图片']) assert.ok(await button(name).isDisabled())
  await thumbs.nth(2).click()
  await snap('06-nine')
  assert.equal(await find('.image-status').innerText(), '')
  assert.equal(calls.length, 0)

  const instructions = ['排版：' + notes[0], '构图：' + notes[1], '人物、配色：' + notes[2]]
  async function startGeneration(brief, number) {
    const started = page.waitForResponse(origin + '/api/generate')
    await click('生成并应用')
    assert.equal((await started).status(), 202)
    await find('.image-status').filter({ hasText: '生成底图' }).waitFor()
    assert.equal(await find('.ai-progress [role=status]').innerText(), '正在生成底图')
    assert.ok(await field('画面描述').isDisabled())
    assert.equal(calls.length, number)
    const input = calls.at(-1)
    assert.equal(input.account, 'hub')
    assert.equal(input.mode, 'poster')
    assert.equal(input.ratio, '3:4')
    assert.equal(input.prompt, brief)
    assert.deepEqual(
      input.references.map((ref) => ref.id),
      nine,
    )
    for (const [i, ref] of input.references.entries()) {
      assert.equal(ref.instruction, instructions[i] || '')
      assert.ok(
        (await photo(ref.id)).equals(readFileSync(ref.path)),
        'Wrong file for image ' + (i + 1),
      )
    }
  }
  await startGeneration(prompt, 1)
  await snap('07-progress')
  finish()
  await find('.ai-end [role=alert]').filter({ hasText: '生成中断' }).waitFor()
  assert.deepEqual(await ids(pages), originalPages)
  assert.deepEqual(await ids(thumbs), nine)
  assert.equal(await field('画面描述').inputValue(), prompt)
  assert.equal(await field('参考要求').inputValue(), notes[2])
  assert.equal((await library()).assets.length, assetCount)
  assert.equal(calls.length, 1, 'Failure should not retry automatically')
  await snap('08-error')

  const revised = prompt + '改为傍晚的室外红土球场。'
  await field('画面描述').fill(revised)
  await startGeneration(revised, 2)
  finish()
  await find('.ai-dialog').waitFor({ state: 'hidden' })
  const generated = (await library()).assets.filter((a) => a.kind === 'generated')
  assert.equal(await find('.ed-title .hint').innerText(), '已存入生成记录')
  assert.equal(generated.length, 1)
  assert.ok((await photo(generated[0].id)).equals(mockOutput))
  assert.doesNotMatch(JSON.stringify(generated), /"noteTitle"|"caption"|周末双打，谁来接下一球/)
  assert.deepEqual(await ids(pages), [generated[0].id])
  assert.deepEqual(await readNote(), generatedNote)
  assert.match(await find('.paper').innerText(), /双打体验课/)
  assert.match(await pages.first().innerText(), /带上搭档/)
  await snap('09-generated-note')
  // Browsing finished posters must never compose the current title over the original.
  await click('素材')
  const material = tiles.first()
  const materialId = (await ids(material))[0]
  await material.click()
  assert.equal((await find('.preview-original').getAttribute('src')).split('/').at(-1), materialId)
  assert.equal(await find('.easel .art').count(), 0)
  assert.deepEqual(await ids(pages), [generated[0].id])
  await snap('09-material-preview')
  await tiles.last().click()
  await page.keyboard.press('Escape')
  assert.deepEqual(await ids(find('.paper')), [generated[0].id])
  assert.match(await find('.paper').innerText(), /带上搭档/)
  assert.deepEqual(await readNote(), generatedNote)
  await material.click()
  await click('返回编辑')
  assert.deepEqual(await ids(pages), [generated[0].id])
  await snap('09-return')
  await material.click()
  await click('添加为新页')
  assert.equal(await pages.count(), 4)
  assert.deepEqual(await ids(find('.paper')), [materialId])
  assert.doesNotMatch(await find('.paper').innerText(), /带上搭档/)
  await click('撤销')
  assert.deepEqual(await ids(pages), [generated[0].id])
  await click('撤销')
  assert.deepEqual(await ids(pages), originalPages)
  assert.doesNotMatch(await find('.paper').innerText(), /带上搭档/)
  assert.deepEqual(await readNote(), { noteTitle: '', caption: '' })
  await click('重做')
  assert.deepEqual(await ids(pages), [generated[0].id])
  assert.deepEqual(await readNote(), generatedNote)
  await editNote(editedNote)
  assert.equal(await field('作品名称').inputValue(), '周末双打体验课')
  await click('画面')
  assert.equal(await field('主标题').inputValue(), generatedPoster.title)
  assert.equal(await field('副标题').inputValue(), generatedPoster.subtitle)
  assert.equal(await field('活动主题').inputValue(), '带上搭档')
  await field('活动主题').fill('来一场双打')
  assert.match(await find('.paper').innerText(), /来一场双打/)
  const title = '周末双打\n体验课'
  const subtitle = '带上你的双打搭档'
  await field('主标题').fill(title)
  await field('副标题').fill(subtitle)
  await click('保存')
  await find('.ed-title .hint').filter({ hasText: 'V2' }).waitFor()
  const saved = (await library()).projects[0]
  assert.equal(saved.prompt, revised)
  assert.equal(saved.originalPrompt, originalPrompt)
  assert.equal(saved.noteTitle, editedNote.noteTitle)
  assert.equal(saved.caption, editedNote.caption)
  assert.equal(saved.pages[0].imageId, generated[0].id)
  assert.equal(saved.pages[0].title, title)
  await snap('09-editor-after')
  await page.setViewportSize(phone)
  await snap('10-phone-after')
  await click('标题与配文')
  assert.deepEqual(await readNote(), editedNote)
  await snap('10-phone-note')
  await click('完成')
  await find('.inspector').waitFor({ state: 'hidden' })
  assert.equal(await mobilePrompt.inputValue(), revised)
  await click('AI 生成图文')
  assert.deepEqual(await ids(thumbs), nine)
  assert.equal(await field('画面描述').inputValue(), revised)
  await thumbs.last().click()
  assert.ok(await button('后移').isDisabled())
  await snap('11-phone-nine')
  await click('关闭')
  await page.setViewportSize(laptop)
  await click('导出')
  await snap('12-export')
  const download = page.waitForEvent('download', { timeout: 60000 })
  await click('下载 PSD')
  const path = join(out, 'example.psd')
  await (await download).saveAs(path)
  const psd = readPsd(readFileSync(path), { useImageData: true, useRawThumbnail: true })
  assert.deepEqual([psd.width, psd.height], [1080, 1440])
  const layer = (name) => psd.children.find((l) => l.name === name)
  assert.ok(layer('照片').placedLayer.id)
  assert.equal(layer('标题').text.text, title)
  assert.equal(layer('副标题').text.text, subtitle)
  assert.equal(layer('活动主题').text.text, '来一场双打')
  await page.reload()
  await find('.nav nav')
    .getByRole('button', { name: /我的作品/ })
    .click()
  await find('.project').first().click()
  assert.deepEqual(await readNote(), editedNote)
  assert.equal(await desktopPrompt.inputValue(), revised)
  assert.equal(await field('作品名称').inputValue(), '周末双打体验课')
  await restorePrompt('top').click()
  assert.equal(await desktopPrompt.inputValue(), originalPrompt)
  await click('撤销')
  assert.equal(await desktopPrompt.inputValue(), revised)
  assert.ok(await button('保存').isDisabled())
  await click('画面')
  assert.equal(await field('主标题').inputValue(), title)
  assert.equal(await field('副标题').inputValue(), subtitle)
  assert.equal(await field('活动主题').inputValue(), '来一场双打')
  assert.equal((await ids(pages))[0], generated[0].id)
  assert.equal(calls.length, 2)

  // A title-only edit must trigger the leave dialog. Continuing keeps the input;
  // discarding then drops the text and image edits without creating another revision.
  await click('标题与配文')
  await field('笔记标题').fill('这次先不保存')
  await click('返回工作台')
  await button('继续编辑').waitFor()
  await snap('13-leave-note')
  await click('继续编辑')
  assert.deepEqual(await readNote(), { ...editedNote, noteTitle: '这次先不保存' })
  await page.goBack()
  await click('继续编辑')
  assert.deepEqual(await readNote(), { ...editedNote, noteTitle: '这次先不保存' })
  await field('笔记配文').fill('')
  const alternative = find('.source-grid > div:not(.picked) .hit').first()
  const alternativeImages = await ids(alternative)
  await alternative.click()
  assert.deepEqual(await ids(pages), [generated[0].id])
  await click('替换底图')
  assert.deepEqual(await ids(pages), alternativeImages)
  assert.notEqual(alternativeImages[0], generated[0].id)
  assert.deepEqual(await readNote(), { noteTitle: '这次先不保存', caption: '' })
  await click('返回工作台')
  await click('放弃修改')
  await find('.project').first().click()
  assert.deepEqual(await readNote(), editedNote)
  assert.deepEqual(await ids(pages), [generated[0].id])
  assert.deepEqual((await library()).projects, [saved])

  // Caption-only save via the leave dialog preserves every image and text layer.
  const amendedNote = { ...editedNote, caption: editedNote.caption + '\n#周末约球' }
  await field('笔记配文').fill(amendedNote.caption)
  await click('返回工作台')
  await click('保存并返回')
  await find('.project').first().click()
  assert.deepEqual(await readNote(), amendedNote)
  const amended = (await library()).projects[0]
  assert.equal(amended.revision, 3)
  assert.deepEqual(amended.pages, saved.pages)
  assert.equal(amended.caption, amendedNote.caption)

  // Switching between blank and finished versions also switches the note.
  async function loadVersion(revision) {
    await click('历史版本')
    await find('.versions .ed-summary')
      .filter({ hasText: '版本 ' + revision + ' ·' })
      .getByRole('button', { name: '载入' })
      .click()
    await click('标题与配文')
  }
  await loadVersion(1)
  assert.equal(await desktopPrompt.inputValue(), originalPrompt)
  assert.deepEqual(await ids(pages), [])
  assert.deepEqual(await readNote(), { noteTitle: '', caption: '' })
  await loadVersion(2)
  assert.equal(await desktopPrompt.inputValue(), revised)
  assert.deepEqual(await ids(pages), [generated[0].id])
  assert.deepEqual(await readNote(), editedNote)
  await click('保存')
  await find('.ed-title .hint').filter({ hasText: 'V4' }).waitFor()
  const restored = (await library()).projects[0]
  assert.deepEqual(restored.pages, saved.pages)
  assert.equal(restored.noteTitle, editedNote.noteTitle)
  assert.equal(restored.caption, editedNote.caption)

  // Reload during a new generation. Recover its result without charging a second job or
  // replacing the already saved artwork on disk.
  mockOutput = await sharp((await fixture(7)).buffer).png().toBuffer()
  await field('当前页画幅').selectOption('9:16')
  await find('.canvas-size').click()
  await click('锁定宽高比')
  await field('宽度').fill('720')
  await click('应用')
  await click('AI 生成图文')
  assert.equal(await button('保留画面文字').getAttribute('aria-pressed'), 'true')
  await click('重新排版')
  await click('复用生图设置')
  assert.equal(await field('画面描述').inputValue(), revised)
  assert.deepEqual(await ids(thumbs), nine)
  await thumbs.nth(2).click()
  assert.equal(await field('参考要求').inputValue(), notes[2])
  assert.equal(calls.length, 2)
  await click('清空')
  await field('画面描述').fill(prompt)
  await click('素材库选图')
  const reloaded = await ids(picks)
  for (const id of three) await picks.nth(reloaded.indexOf(id)).click()
  await click('添加 3 张')
  await click('生成并替换')
  await find('.image-status').filter({ hasText: '生成底图' }).waitFor()
  assert.equal(calls.length, 3)
  assert.equal(calls[2].ratio, '9:16')
  assert.deepEqual(calls[2].size, { width: 720, height: 1280 })
  assert.deepEqual(
    calls[2].references.map((r) => r.id),
    three,
  )
  page.once('dialog', (dialog) => dialog.accept())
  await page.reload()
  await find('.hero').waitFor()
  finish()
  await find('.toast').filter({ hasText: '上次生成的底图已加入素材库' }).waitFor()
  assert.equal(calls.length, 3)
  const recovered = await library()
  assert.equal(recovered.assets.filter((a) => a.kind === 'generated').length, 2)
  assert.equal(recovered.projects[0].pages[0].imageId, generated[0].id)
  assert.equal(recovered.projects[0].pages[0].ratio, '3:4')
  assert.deepEqual(recovered.projects, [restored])
  assert.deepEqual(copyCalls, [], 'Saving and reopening notes must not trigger new writing jobs')
  await snap('14-recovered')
  await click('打开图文')
  assert.deepEqual(await readNote(), generatedNote)
  assert.match(await find('.paper').innerText(), /双打体验课/)
  assert.match(await find('.paper').innerText(), /带上搭档/)
  assert.equal(await field('当前页画幅').inputValue(), '9:16')
  assert.match(await find('.canvas-size').innerText(), /720 × 1280 px/)
  const detachedImages = await ids(pages)
  assert.equal(detachedImages.length, 1)
  assert.notEqual(detachedImages[0], generated[0].id)
  await click('AI 再写一版')
  await click('生成标题和配文')
  await click('保留原文')
  assert.deepEqual(await readNote(), generatedNote)
  await click('AI 再写一版')
  await click('生成标题和配文')
  await click('使用新文案')
  assert.equal((await readNote()).noteTitle, '搭档，球场见')
  assert.deepEqual(await ids(pages), detachedImages)
  await click('撤销')
  assert.deepEqual(await readNote(), generatedNote)
  await page.goBack()
  await click('放弃修改')
  await find('.hero').waitFor()
  assert.equal(await button('打开图文').count(), 0)
  assert.deepEqual((await library()).projects, [restored])

  await find('.nav nav')
    .getByRole('button', { name: /品牌设置/ })
    .click()
  await field('配文范例').fill('球落到底线，笑声传到隔壁场。')
  assert.doesNotMatch(await find('.manage-settings').innerText(), /发给 Codex/)
  await click('保存设置')
  await find('.toast').filter({ hasText: '已保存品牌设置' }).waitFor()
  await snap('15-brand')
  await find('.nav nav')
    .getByRole('button', { name: /创作台/ })
    .click()
  await field('图文主题').fill('双打搭档')
  await click('开始创作')
  await click('标题与配文')
  await click('AI 写配文')
  assert.equal(await find('#copy-prompt').inputValue(), '双打搭档')
  assert.doesNotMatch(await find('.note-dialog').innerText(), /发给 Codex|仅生成文字/)
  await click('生成标题和配文')
  await find('.edit-modal').waitFor({ state: 'hidden' })
  assert.match(copyCalls.at(-1).guide, /球落到底线/)
  assert.equal((await readNote()).noteTitle, '搭档，球场见')
  assert.deepEqual(await ids(pages), [])
  await click('AI 生成图文')
  await click('生成并应用')
  await find('.image-status').filter({ hasText: '生成底图' }).waitFor()
  finish()
  await click('保留原文')
  assert.equal((await readNote()).noteTitle, '搭档，球场见')
  assert.equal((await ids(pages)).length, 1)
  await click('返回工作台')
  await click('放弃修改')
  assert.deepEqual((await library()).projects, [restored])
  // The same canvas controls must work on blank pages and existing projects.
  await click('开始创作')
  const size = find('.desk-tools .canvas-size')
  const checkSize = async (w, h) => {
    assert.equal((await size.innerText()).trim(), w + ' × ' + h + ' px')
    const paper = await find('.paper .art').boundingBox()
    assert.ok(Math.abs(paper.width - paper.height * w / h) < 1)
  }
  await checkSize(1080, 1440)
  await size.click()
  await click('锁定宽高比')
  await field('宽度').fill('900')
  assert.equal(await field('高度').inputValue(), '1200')
  await click('交换宽高')
  await field('高度').fill('720')
  assert.equal(await field('宽度').inputValue(), '960')
  await field('高度').press('Enter')
  await checkSize(960, 720)
  await click('撤销')
  await checkSize(1080, 1440)
  await click('重做')
  await checkSize(960, 720)
  await size.click()
  for (const invalid of ['', '-2', '123.4', '50', '5000', '1e3']) {
    await field('宽度').fill(invalid)
    assert.ok(await button('应用').isDisabled())
  }
  await click('取消')
  await checkSize(960, 720)
  await field('当前页画幅').selectOption('3:4')
  await checkSize(1080, 1440)
  await find('.source-grid .hit').first().click()
  await click('用作底图')
  await snap('16-size-entry')
  await size.click()
  await field('宽度').fill('1920')
  await field('高度').fill('1080')
  await snap('17-size-preview')
  await click('应用')
  await checkSize(1920, 1080)
  assert.equal(await field('当前页画幅').inputValue(), '16:9')
  await click('新增一页')
  await checkSize(1920, 1080)
  await page.setViewportSize(phone)
  await size.click()
  await field('宽度').fill('723')
  await field('高度').fill('1043')
  await snap('18-size-mobile')
  await click('应用')
  await checkSize(723, 1043)
  for (const width of [320, 360, 390, 851, 1041]) {
    await page.setViewportSize({ width, height: 800 })
    assert.ok(await find('.desk-tools').evaluate(el => el.scrollWidth <= el.clientWidth))
  }
  await page.setViewportSize(laptop)
  await click('第 1 页')
  await checkSize(1920, 1080)
  await click('保存')
  await find('.ed-title .hint').filter({ hasText: 'V1' }).waitFor()
  await page.reload()
  await find('.nav nav').getByRole('button', { name: /我的作品/ }).click()
  await find('.project').first().click()
  await checkSize(1920, 1080)
  await snap('19-size-saved')
  await click('导出')
  assert.match(await find('.ed-summary').innerText(), /1920 × 1080 px/)
  await snap('20-size-export')
  await find('.format').filter({ hasText: '高清 PNG' }).click()
  const imageDownload = page.waitForEvent('download', { timeout: 60000 })
  await click('下载 PNG')
  const info = await sharp(await (await imageDownload).path()).metadata()
  assert.deepEqual([info.width, info.height], [1920, 1080])
  await click('第 2 页')
  await checkSize(723, 1043)
  await field('当前页画幅').selectOption('1:1')
  await click('保存')
  await find('.ed-title .hint').filter({ hasText: 'V2' }).waitFor()
  await loadVersion(1)
  await checkSize(1920, 1080)
  await click('第 2 页')
  await checkSize(723, 1043)
  await click('返回工作台')
  await click('放弃修改')
  await find('.work-filter').getByRole('button', { name: '生成记录' }).click()
  assert.equal(await find('.generated-work').count(), 3)
  await snap('21-generation-archive')
  await find('.generated-work').filter({ hasText: '第 2 版' }).first().click()
  await find('.editor').waitFor()
  await checkSize(720, 1280)
  assert.equal(await pages.count(), 3)
  await click('本页版本')
  assert.equal(await find('.record-item').count(), 2)
  await snap('22-page-versions')
  const record = n => find('.record-item').filter({ hasText: '第 ' + n + ' 版' }).first()
  await record(1).click()
  await button('切换到这版').waitFor()
  assert.deepEqual(await ids(pages), detachedImages)
  await snap('23-version-preview')
  await click('切换到这版')
  await checkSize(1080, 1440)
  assert.equal(await desktopPrompt.inputValue(), revised)
  assert.deepEqual(await ids(pages), [generated[0].id])
  assert.deepEqual(await readNote(), generatedNote)
  await click('画面')
  await field('活动主题').fill('这一版可以继续改')
  assert.match(await find('.paper').innerText(), /这一版可以继续改/)
  await snap('24-version-edited')
  await record(2).click()
  await click('切换到这版')
  await checkSize(720, 1280)
  await click('撤销')
  assert.match(await find('.paper').innerText(), /这一版可以继续改/)
  await click('重做')
  assert.deepEqual(await ids(pages), detachedImages)
  await page.setViewportSize(phone)
  await click('本页版本')
  await snap('25-phone-records')
  await record(1).click()
  await button('切换到这版').waitFor()
  await snap('26-phone-record-preview')
  await click('切换到这版')
  await page.setViewportSize(laptop)
  assert.match(await find('.paper').innerText(), /带上搭档/)
  assert.doesNotMatch(await find('.paper').innerText(), /这一版可以继续改/)
  page.once('dialog', dialog => dialog.accept())
  await page.reload()
  await find('.editor').waitFor()
  assert.deepEqual(await ids(pages), [generated[0].id])
  await click('本页版本')
  assert.equal(await find('.record-item').count(), 2)
  await editNote(editedNote)
  await record(2).click()
  await field('同时切换标题和配文').uncheck()
  await click('切换到这版')
  assert.deepEqual(await readNote(), editedNote)
  await record(1).click()
  await click('复制为新页')
  assert.deepEqual(await ids(pages), [...detachedImages, generated[0].id])
  await tiles.first().click()
  await click('添加为参考图')
  await find('.ref-thumb').first().waitFor()
  assert.equal(calls.length, 4)

  // A profile refresh changes the selectable gallery without breaking a saved page.
  await click('关闭')
  await click('返回工作台')
  await click('放弃修改')
  await find('.nav nav').getByRole('button', { name: /创作台/ }).click()
  await field('创作账号').selectOption(initial.posts[0].account)
  await click('AI 创作')
  await find('.ai-dialog').waitFor()
  await click('关闭')
  await tiles.first().click()
  await click('用作底图')
  await field('作品名称').fill('原图保留测试')
  await click('保存')
  await find('.ed-title .hint').filter({ hasText: 'V1' }).waitFor()
  const previousImage = initial.posts[0].images[0].id
  assert.deepEqual(await ids(find('.paper')), [previousImage])
  await click('返回工作台')
  await click('新增品牌')
  await find('.brand-input textarea').fill('https://www.xiaohongshu.com/user/profile/' + 'a'.repeat(24))
  await click('导入品牌')
  await click('更新并进入创作台')
  await find('.brand-import').waitFor({ state: 'hidden' })
  const newImage = (await library()).posts[0].images[0].id
  assert.notEqual(newImage, previousImage)
  await page.reload()
  await find('.nav nav').getByRole('button', { name: /我的作品/ }).click()
  await find('.project').filter({ hasText: '原图保留测试' }).click()
  await find('.paper img').waitFor()
  assert.deepEqual(await ids(find('.paper')), [previousImage])
  assert.deepEqual(await ids(find('.sources .source-grid')), [newImage])
  await snap('27-saved-image')

  // A direct image request works without a Codex session. Text and the existing layout stay local.
  codexAvailable = false
  configured.minimax = true
  assert.equal(apiCalls.length, 0)
  await click('标题与配文')
  await editNote(editedNote)
  await click('画面')
  await field('主标题').fill('周末双打')
  await snap('28-image-entry')
  await click('AI 生成图文')
  await button('重新检测').waitFor()
  await provider.selectOption('minimax')
  const apiBrief = '傍晚的室外网球场，两位搭档在网前击掌，左上方留白。'
  await field('画面描述').fill(apiBrief)
  await click('当前底图')
  await describe(0, ['光影'], '傍晚的自然光')
  assert.match(await find('.image-status').innerText(), /参考图.*MiniMax.*计费/)
  assert.match(await find('.ai-outcome').innerText(), /保留画面文字和笔记文案/)
  await snap('28-api-ready')
  await page.setViewportSize(phone)
  await snap('28-api-mobile')
  await page.setViewportSize(laptop)
  await click('生成并替换')
  await find('.ai-dialog').waitFor({ state: 'hidden' })
  assert.equal(apiCalls.length, 1)
  assert.equal(apiCalls[0].provider, 'minimax')
  assert.equal(apiCalls[0].prompt, apiBrief)
  assert.equal(apiCalls[0].references.length, 1)
  assert.equal(apiCalls[0].references[0].instruction, '光影：傍晚的自然光')
  assert.equal(calls.length, 4)
  const apiAsset = (await library()).assets.find(a => a.generation?.provider === 'minimax')
  assert.deepEqual(await ids(find('.paper')), [apiAsset.id])
  await find('.record-item').filter({hasText:'MiniMax H3 Image'}).first().waitFor()
  assert.equal(await field('主标题').inputValue(), '周末双打')
  await click('标题与配文')
  assert.deepEqual(await readNote(), editedNote)
  assert.doesNotMatch(await find('.editor').innerText(), /未生成新的笔记文案/)
  await click('AI 生成图文')
  await provider.selectOption('codex')
  await click('复用生图设置')
  assert.equal(await provider.inputValue(), 'minimax')
  assert.deepEqual(await ids(thumbs), [previousImage])
  assert.equal(await field('画面描述').inputValue(), apiBrief)
  assert.equal(apiCalls.length, 1)
  await snap('28-api-reuse')
  assert.deepEqual(errors, [])
  console.log(
    'Passed: clean previews, version switching, generation archive, prompt editing and recovery, references, image and note generation, provider selection, API-only backgrounds, undo, edits, leave, reload, custom canvas, PNG and PSD layers. Simulated generation only.',
  )
} catch (error) {
  console.error(errors, await find('dialog[open]').allInnerTexts())
  await page.screenshot({ path: join(out, 'failure.jpg') })
  throw error
} finally {
  finish?.()
  await browser.close()
  server.close()
  server.closeAllConnections()
  db.close()
}
