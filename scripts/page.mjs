// Clicks through the built page in a real browser. Run `npm run build` first.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'

const server = await preview({ preview: { port: 0 }, logLevel: 'error' })
const url = `http://localhost:${server.httpServer.address().port}/`
const browser = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
async function open(path, viewport = { width: 1000, height: 680 }) {
  const page = await browser.newPage({ viewport })
  page.errors = []
  page.on('pageerror', (e) => page.errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()) })
  await page.goto(url + path)
  await page.waitForFunction(() => window.lb, null, { timeout: 60000 })
  return page
}
// Slow machines draw few frames, so run the physics on instead of waiting for it.
const finish = async (page) => {
  await page.waitForFunction(() => lb.engine.doomed > 0, null, { timeout: 90000 })
  await page.evaluate(() => { for (let i = 0; i < 2400 && lb.engine.down < lb.engine.doomed; i++) lb.engine.advance(1 / 60) })
  await page.locator('#acts').waitFor({ timeout: 60000 })
}
const checks = {
  async 'knocking out the small file takes everything that needs it, and rebuilding brings it back'() {
    const page = await open('?test')
    await page.locator('#go').click()
    await finish(page)
    const expected = await page.evaluate(() => lb.graph.load[lb.fragile])
    assert.equal(await page.locator('#down').innerText(), expected.toLocaleString('en'))
    assert.match(await page.locator('#say').innerText(), /of opencode/)
    await page.getByRole('button', { name: 'Rebuild' }).click()
    await page.getByRole('heading', { name: /holding up opencode/ }).waitFor()
    assert.equal(await page.evaluate(() => lb.engine.down), 0)
    return page
  },
  async 'clicking a tower shows what needs it before anything falls'() {
    const page = await open('?test')
    // The camera turns slowly, so aim again until the click lands on a tower.
    for (let i = 0; i < 8 && !(await page.locator('#back').count()); i++) {
      const p = await page.evaluate(() => { const tall = lb.engine.plots.reduce((b, q, k, all) => (q.h > all[b].h ? k : b), 0); return lb.stage.where(tall) })
      await page.mouse.click(p.x, p.y + 6)
      await page.waitForTimeout(200)
    }
    assert.match(await page.locator('#say').innerText(), /lines?\. /)
    assert.equal(await page.evaluate(() => lb.engine.doomed), 0)
    await page.locator('#back').click()
    await page.getByRole('heading', { name: /holding up opencode/ }).waitFor()
    return page
  },
  async 'a link replays the same knock'() {
    const page = await open('?test#packages/schema/src/schema.ts')
    await page.getByRole('heading', { name: 'schema.ts is gone' }).waitFor()
    return page
  },
  async 'a phone fits the words on the screen'() {
    const page = await open('?test', { width: 390, height: 844 })
    assert.ok(await page.evaluate(() => { const r = document.getElementById('go').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom < innerHeight * 0.5 }))
    return page
  },
}
let failed = 0
for (const [name, check] of Object.entries(checks)) {
  try {
    const page = await check()
    assert.deepEqual(page.errors, [])
    console.log(`ok: ${name}`)
  } catch (e) { failed++; console.error(`FAILED: ${name}\n${e.stack}`) }
  // A page left open keeps drawing, and slows the next check.
  for (const context of browser.contexts()) await context.close()
}
await browser.close()
await server.close()
process.exit(failed ? 1 : 0)
