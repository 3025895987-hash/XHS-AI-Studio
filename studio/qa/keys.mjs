// Exercise the real local key manager against a separate, initially empty workspace.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { createStudio } from '../server/index.mjs'
import { createImageApi } from '../server/image-api.mjs'

const tmp = join(import.meta.dirname, '..', 'tmp')
await mkdir(tmp, {recursive:true})
const out = await mkdtemp(join(tmp, 'qa-keys-'))
console.log('Key management test artifacts', out)
const errors = []
const blocked = () => { errors.push('Unexpected external request'); throw Error('Offline test') }
const imageApi = createImageApi({directory:out, env:{}, fetch:blocked})
const { app, db } = createStudio({
  dataDir:join(out, 'data'), imageApi, collectBrand:blocked, openXhs:blocked,
  codex:{ status:blocked, generate:blocked, writeCopy:blocked },
})
const browser = await chromium.launch({channel:'chrome', headless:true})
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const desktop = {width:1440, height:960}
const phone = {width:390, height:844}
const page = await browser.newPage({viewport:desktop, locale:'zh-CN', serviceWorkers:'block'})
page.setDefaultTimeout(15000)
page.on('pageerror', error => errors.push(error.name))
await page.route('**/*', route => {
  if (new URL(route.request().url()).origin === origin) return route.continue()
  errors.push('Unexpected remote address')
  return route.abort()
})
const button = (name, within = page) => within.getByRole('button', {name, exact:true})
const modal = page.locator('.api-keys-dialog')
const field = modal.locator('input[type=password]')
const click = (name, within) => button(name, within).click()
const key = 'sk-proj-' + randomUUID()
const other = 'sk-proj-' + randomUUID()
const mini = 'sk-api-' + randomUUID()
const ark = 'ark-' + randomUUID()

async function snap(name) {
  await page.screenshot({path:join(out, name + '.jpg'), quality:92, animations:'disabled'})
  assert.ok(await page.locator('dialog[open]').evaluateAll(nodes => nodes.every(d =>
    d.scrollWidth <= d.clientWidth + 1 && d.getBoundingClientRect().width <= innerWidth)), name)
}
async function checkProvider(name) {
  await field.waitFor()
  assert.equal(await button(name, modal).getAttribute('aria-pressed'), 'true')
  assert.equal(await field.inputValue(), '')
  assert.equal(await field.getAttribute('autocomplete'), 'off')
}
async function save(secret, action = '保存密钥') {
  await field.fill(secret)
  const result = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().startsWith(origin + '/api/keys/'))
  await click(action, modal)
  const response = await result
  assert.equal(response.status(), 200)
  assert.ok(!(await response.text()).includes(secret))
}

try {
  await page.goto(origin)
  await button('API 密钥').waitFor()
  await snap('01-entry')
  await click('API 密钥')
  await checkProvider('OpenAI')
  assert.ok(await button('保存密钥', modal).isDisabled())
  await snap('02-keys')
  await field.fill(key)
  await click('MiniMax', modal)
  await checkProvider('MiniMax')
  await click('OpenAI', modal)
  await checkProvider('OpenAI')
  await field.fill('invalid')
  await click('保存密钥', modal)
  await modal.locator('[role=alert]').waitFor()
  assert.equal(await field.inputValue(), '')
  await save(key)
  await button('更换密钥', modal).waitFor()
  await checkProvider('OpenAI')
  await snap('03-saved')
  await save(other, '更换密钥')
  await button('删除密钥', modal).waitFor()
  await click('删除密钥', modal)
  await click('取消', modal)
  await click('完成', modal)
  await page.reload()
  await click('API 密钥')
  await checkProvider('OpenAI')
  await click('删除密钥', modal)
  await snap('04-delete')
  await click('确认删除', modal)
  await button('保存密钥', modal).waitFor()
  await click('完成', modal)
  assert.equal(imageApi.status().openai, false)

  await page.setViewportSize(phone)
  await click('打开导航')
  await click('API 密钥')
  await checkProvider('OpenAI')
  await snap('05-phone')
  await click('完成', modal)
  await page.setViewportSize(desktop)
  await click('新增品牌')
  const url = 'https://www.xiaohongshu.com/user/profile/' + 'a'.repeat(24)
  const brand = page.locator('.brand-import')
  await brand.locator('textarea').fill(url)
  await button('配置密钥', brand).waitFor()
  await snap('06-brand-entry')
  await click('配置密钥', brand)
  await checkProvider('OpenAI')
  await save(key)
  await brand.locator('.brand-actions button:enabled').waitFor()
  assert.equal(await brand.locator('textarea').inputValue(), url)
  await click('管理密钥', brand)
  await click('删除密钥', modal)
  await click('确认删除', modal)
  await button('配置密钥', brand).waitFor()
  assert.ok(await button('导入品牌', brand).isDisabled())
  await click('关闭', brand)
  const prompt = '周末双打体验课'
  await page.getByLabel('图文主题', {exact:true}).fill(prompt)
  await click('开始创作')
  await click('标题与配文')
  await click('AI 写配文')
  const note = page.locator('.note-dialog')
  await button('配置密钥', note).waitFor()
  await snap('07-copy-entry')
  await click('配置密钥', note)
  await save(other)
  await note.locator('button.primary:enabled').waitFor()
  assert.equal(await note.locator('textarea').inputValue(), prompt)
  await click('关闭')
  await click('AI 生成图文')
  const ai = page.locator('.ai-dialog')
  const picker = ai.getByLabel('生图方式')
  for (const [id, name, secret] of [['minimax','MiniMax',mini], ['seedream','Seedream',ark]]) {
    await picker.selectOption(id)
    await button('配置密钥', ai).waitFor()
    await snap('08-' + id + '-entry')
    await click('配置密钥', ai)
    await checkProvider(name)
    await save(secret)
    await ai.locator('.ai-submit button.primary:enabled').waitFor()
    assert.equal(await picker.inputValue(), id)
    assert.equal(await ai.getByLabel('画面描述').inputValue(), prompt)
  }
  assert.deepEqual(imageApi.status(), {openai:true, minimax:true, seedream:true})
  const client = await page.evaluate(() => JSON.stringify([sessionStorage, localStorage, document.body.outerHTML]))
  for (const secret of [key, other, mini, ark]) assert.ok(!client.includes(secret))
  assert.deepEqual(errors, [])
  console.log('Passed: key management, persistence, deletion, entry points and draft preservation.')
} finally {
  await browser.close()
  server.close()
  server.closeAllConnections()
  db.close()
}
