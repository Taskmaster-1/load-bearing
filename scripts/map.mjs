// Maps which source files need which others in a JavaScript or TypeScript repo.
// Usage: node scripts/map.mjs <folder with a git clone> <owner/name> <output.json>
//
// Only imports that are still there after compiling count, so type-only imports are left out.
// So are tests, examples, and imports that load later, on demand.
import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import * as esbuild from 'esbuild'

const [root, repo, out] = process.argv.slice(2)
if (!out) { console.error('Usage: node scripts/map.mjs <clone> <owner/name> <output.json>'); process.exit(1) }
const git = (...a) => execFileSync('git', a, { cwd: root, maxBuffer: 1e9 }).toString().trim()
const read = (f) => readFileSync(path.join(root, f), 'utf8')
const { posix } = path

const all = git('ls-files').split('\n')
const have = new Set(all)
const isCode = (f) => /\.(ts|tsx|js|jsx|mts|mjs)$/.test(f) && !/\.d\.ts$/.test(f)
const isTest = (f) => /(^|\/)(test|tests|__tests__|e2e|fixtures?|bench|samples|examples)\//.test(f) || /\.(test|spec|stories|bench)\.[a-z]+$/.test(f)

const packages = {}
for (const f of all.filter((f) => /(^|\/)package\.json$/.test(f))) {
  try { const json = JSON.parse(read(f)); if (json.name) packages[json.name] ??= { dir: posix.dirname(f), json } } catch { /* Not every package.json is valid, such as test fixtures. */ }
}
const byDepth = Object.values(packages).sort((a, b) => b.dir.length - a.dir.length)
const aliases = all.filter((f) => /tsconfig\.json$/.test(f)).flatMap((f) => {
  const dir = posix.dirname(f)
  return [...read(f).matchAll(/"([~@][^"*]*\/)\*"\s*:\s*\[\s*"([^"*]+)\*"/g)].map((m) => ({ dir, prefix: m[1], to: posix.join(dir, m[2]) }))
}).sort((a, b) => b.dir.length - a.dir.length)

function file(p) {
  p = posix.normalize(p)
  if (have.has(p) && isCode(p)) return p
  for (const base of [p, p.replace(/\.(m?js|jsx)$/, '')]) {
    for (const end of ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '/index.ts', '/index.tsx', '/index.js']) if (have.has(base + end)) return base + end
  }
  return null
}
const flat = (v) => typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(flat) : v && typeof v === 'object' ? Object.entries(v).filter(([k]) => k !== 'types').flatMap(([, x]) => flat(x)) : []
function mapped(map, key) {
  if (typeof map === 'string' || Array.isArray(map) || !Object.keys(map).some((k) => /^[.#]/.test(k))) map = { '.': map }
  if (map[key] !== undefined) return flat(map[key])
  for (const k of Object.keys(map).filter((k) => k.includes('*')).sort((a, b) => b.length - a.length)) {
    const [a, b] = k.split('*')
    if (key.startsWith(a) && key.endsWith(b) && key.length >= k.length - 1) return flat(map[k]).map((x) => x.replaceAll('*', key.slice(a.length, key.length - b.length)))
  }
  return []
}
/** The files an import can lead to. There can be several, such as one for Bun and one for Node. */
function resolve(from, spec) {
  spec = spec.replace(/\?.*$/, '')
  const found = (dir, list) => list.map((x) => file(posix.join(dir, x))).filter(Boolean)
  if (spec.startsWith('.')) return found(posix.dirname(from), [spec])
  for (const t of aliases) if (from.startsWith(`${t.dir}/`) && spec.startsWith(t.prefix)) { const f = file(t.to + spec.slice(t.prefix.length)); if (f) return [f] }
  if (spec.startsWith('#')) {
    const p = byDepth.find((p) => from.startsWith(`${p.dir}/`) && p.json.imports)
    return p ? found(p.dir, mapped(p.json.imports, spec)) : []
  }
  const name = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/')
  const p = packages[name]
  if (!p) return []
  const key = `.${spec.slice(name.length)}`
  return found(p.dir, p.json.exports ? mapped(p.json.exports, key) : [key === '.' ? p.json.module ?? p.json.main ?? 'src/index' : key])
}

const files = all.filter((f) => isCode(f) && !isTest(f) && !lstatSync(path.join(root, f)).isSymbolicLink())
const index = new Map(files.map((f, i) => [f, i]))
const loaders = { '.ts': 'ts', '.mts': 'ts', '.tsx': 'tsx', '.js': 'js', '.mjs': 'js', '.jsx': 'jsx' }
const lines = [], needs = []
await Promise.all(files.map(async (f, i) => {
  const text = read(f)
  lines[i] = text.split('\n').length
  let code = text
  try { code = (await esbuild.transform(text, { loader: loaders[path.extname(f)], jsx: 'preserve', logLevel: 'silent', tsconfigRaw: '{}' })).code } catch { console.warn(`Could not compile ${f}, so its type-only imports are counted too.`) }
  // Stop at brackets and equals signs, so `export const x = lazy(() => import('./y'))` does not count.
  const specs = new Set([...code.matchAll(/^\s*(?:import\s*|(?:import|export)\b[^;'"()=]*?\bfrom\s*)["']([^"'\n]+)["']/gm)].map((m) => m[1]))
  needs[i] = [...new Set([...specs].flatMap((s) => resolve(f, s)))].map((x) => index.get(x)).filter((x) => x !== undefined && x !== i)
}))
await esbuild.stop()
writeFileSync(out, JSON.stringify({ repo, commit: git('rev-parse', '--short=8', 'HEAD'), date: git('log', '-1', '--format=%cs'), files, lines, needs }))
console.log(`${files.length} files, ${needs.flat().length} imports`)
