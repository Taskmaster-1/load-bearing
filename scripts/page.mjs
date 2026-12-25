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
  async 'pasting a repo builds its city'() {
    const page = await open('?test')
    // Stands in for GitHub, so this check never depends on it.
    const files = {
      'package.json': '{"name":"toy"}',
      'src/id.ts': 'export const id = 1',
      'src/user.ts': "import { id } from './id'\nexport const user = id",
      'src/app.ts': "import { user } from './user.js'\nconsole.log(user)",
      'src/only-types.ts': "import type { id } from './id'\nexport type Id = typeof id",
      'src/later.ts': "export const later = () => import('./id')",
      'test/id.test.ts': "import { id } from '../src/id'",
    }
    await page.context().route('https://api.github.com/**', (r) => r.fulfill({ json: r.request().url().includes('/commits/')
      ? { sha: 'a'.repeat(40), commit: { committer: { date: '2026-01-02T00:00:00Z' } } }
      : { truncated: false, tree: Object.keys(files).map((path) => ({ path, mode: '100644', type: 'blob' })) } }))
    await page.context().route('https://raw.githubusercontent.com/**', (r) => r.fulfill({ body: files[r.request().url().split('/').slice(6).join('/')] }))
    await page.locator('#repo').fill('not a repo')
    await page.locator('#try button').click()
    await page.getByText('Paste a link like').waitFor()
    await page.locator('#repo').fill('https://github.com/someone/toy.git')
    await page.locator('#try button').click()
    await page.getByRole('heading', { name: /holding up toy/ }).waitFor({ timeout: 60000 })
    // Load it again as a shared link would, with the hooks this check needs.
    await page.goto(`${url}?test&repo=someone/toy`)
    await page.waitForFunction(() => window.lb, null, { timeout: 60000 })
    const { graph, fragile } = await page.evaluate(() => ({ graph: { files: lb.graph.repo.files, load: [...lb.graph.load] }, fragile: lb.graph.repo.files[lb.fragile] }))
    assert.equal(graph.files.length, 5, 'tests are left out')
    assert.equal(fragile, 'src/id.ts')
    assert.equal(graph.load[graph.files.indexOf('src/id.ts')], 2, 'types and on-demand imports do not count')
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
