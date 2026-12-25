// Works out which source files need which others in a JavaScript or TypeScript repo.
// The page and scripts/map.mjs both use it, so they always agree.
import { transform } from 'sucrase'
import type { Repo } from './graph'

export type Source = {
  repo: string; commit: string; date: string
  /** Every file in the repo, leaving out symbolic links. */
  paths: string[]
  read: (path: string) => Promise<string>
  progress?: (done: number, total: number) => void
}

const isCode = (f: string) => /\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/.test(f) && !/\.d\.[mc]?ts$|\.min\.js$/.test(f)
const isTest = (f: string) => /(^|\/)(test|tests|__tests__|__mocks__|e2e|fixtures?|bench|samples|examples|node_modules)\//.test(f) || /\.(test|spec|stories|bench)\.[a-z]+$/.test(f)
export const isSource = (f: string) => isCode(f) && !isTest(f)
const isSetting = (f: string) => /(^|\/)(package|[jt]sconfig[\w.-]*)\.json$/.test(f) && !/(^|\/)node_modules\//.test(f)

const dirname = (p: string) => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''
function join(...parts: string[]) {
  const out: string[] = []
  for (const part of parts.join('/').split('/')) {
    if (part === '..') out.pop()
    else if (part && part !== '.') out.push(part)
  }
  return out.join('/')
}

type Exports = string | null | Exports[] | { [key: string]: Exports }
type Package = { name?: string; main?: string; module?: string; exports?: Exports; imports?: Exports }

const flat = (v: Exports | undefined): string[] => typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(flat)
  : v ? Object.entries(v).filter(([k]) => k !== 'types').flatMap(([, x]) => flat(x)) : []
function mapped(field: Exports, key: string): string[] {
  const map = (field && typeof field === 'object' && !Array.isArray(field) && Object.keys(field).some((k) => /^[.#]/.test(k)) ? field : { '.': field }) as { [key: string]: Exports }
  if (map[key] !== undefined) return flat(map[key])
  for (const k of Object.keys(map).filter((k) => k.includes('*')).sort((a, b) => b.length - a.length)) {
    const [a, b] = k.split('*')
    if (key.startsWith(a) && key.endsWith(b) && key.length >= k.length - 1) return flat(map[k]).map((x) => x.replaceAll('*', key.slice(a.length, key.length - b.length)))
  }
  return []
}

/** The imports still there once types are gone. Imports that load later, on demand, are left out. */
export function importsOf(path: string, text: string): Set<string> {
  let code = text
  const typed = /\.[mc]?tsx?$/.test(path)
  try {
    // Sucrase does not compile namespaces, and would drop imports that are only used inside one.
    if (!(typed && /^\s*(?:export\s+)?namespace\s+\w/m.test(text))) code = transform(text, { transforms: [...(typed ? ['typescript' as const] : []), ...(/\.[mc]?ts$/.test(path) ? [] : ['jsx' as const])], jsxRuntime: 'preserve', disableESTransforms: true }).code
  } catch { /* Unusual syntax. Read it as it is, which can only count too many type imports. */ }
  code = code.replace(/^\s*(?:import|export)\s+type\b[^'"=;]*\bfrom\s*['"][^'"\n]*['"]/gm, '')
    .replace(/^\s*import\s*\{(?:\s*type\s+[\w$]+(?:\s+as\s+[\w$]+)?\s*,?)+\s*\}\s*from\s*['"][^'"\n]*['"]/gm, '')
  const found = new Set<string>()
  // Stop at brackets and equals signs, so `export const x = lazy(() => import('./y'))` does not count.
  for (const m of code.matchAll(/(?:^|;)[ \t]*(?:import\s*|(?:import|export)\b[^;'"()=]*?\bfrom\s*)["']([^"'\n]+)["']/gm)) found.add(m[1])
  for (const m of code.matchAll(/^(?:(?:const|let|var)\b[^;'"()]*=\s*)?require\(\s*["']([^"'\n]+)["']\s*\)/gm)) found.add(m[1])
  return found
}

export async function mapRepo(source: Source): Promise<Repo> {
  const { paths, read } = source, have = new Set(paths)
  const files = paths.filter(isSource), settings = paths.filter(isSetting), text = new Map<string, string>()
  const wanted = [...settings, ...files]
  let next = 0, done = 0
  await Promise.all(Array.from({ length: 80 }, async () => {
    while (next < wanted.length) {
      const f = wanted[next++]
      text.set(f, await read(f))
      source.progress?.(++done, wanted.length)
    }
  }))

  const packages: { [name: string]: { dir: string; json: Package } } = {}
  for (const f of settings.filter((f) => /(^|\/)package\.json$/.test(f))) {
    try { const json = JSON.parse(text.get(f)!) as Package; if (json.name) packages[json.name] ??= { dir: dirname(f), json } } catch { /* Some are broken on purpose, such as test fixtures. */ }
  }
  const byDepth = Object.values(packages).sort((a, b) => b.dir.length - a.dir.length)
  const inside = (f: string, dir: string) => dir === '' || f.startsWith(`${dir}/`)
  const aliases = settings.filter((f) => /[jt]sconfig[\w.-]*\.json$/.test(f)).flatMap((f) => {
    const dir = dirname(f), body = text.get(f)!, base = /"baseUrl"\s*:\s*"([^"]+)"/.exec(body)?.[1] ?? '.'
    return [...body.matchAll(/"([^"*./][^"*]*)(\*?)"\s*:\s*\[\s*"([^"*]+)(\*?)[^"]*"/g)]
      .filter((m) => m[2] ? m[1].endsWith('/') && m[4] : /^\.{0,2}\//.test(m[3])).map((m) => ({ dir, exact: !m[2], prefix: m[1], to: join(dir, base, m[3]) }))
  }).sort((a, b) => b.dir.length - a.dir.length)

  function file(p: string): string | null {
    if (have.has(p) && isCode(p)) return p
    for (const base of [p, p.replace(/\.([mc]?js|jsx)$/, '')]) {
      for (const end of ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '/index.ts', '/index.tsx', '/index.js', '/index.jsx', '/index.mjs']) if (have.has(base + end)) return base + end
    }
    return null
  }
  const found = (dir: string, list: string[]) => list.map((x) => file(join(dir, x))).filter((x): x is string => x !== null)
  /** The files an import can lead to. There can be several, such as one for Bun and one for Node. */
  function resolve(from: string, spec: string): string[] {
    spec = spec.replace(/\?.*$/, '')
    if (spec.startsWith('.')) return found(dirname(from), [spec])
    for (const t of aliases) {
      if (!inside(from, t.dir) || !(t.exact ? spec === t.prefix : spec.startsWith(t.prefix))) continue
      // An alias to a file of types means that something outside the repo provides the code.
      if (t.exact && /\.d\.[mc]?ts$/.test(t.to)) return []
      const f = file(join(t.to, spec.slice(t.prefix.length))); if (f) return [f]
    }
    if (spec.startsWith('#')) {
      const p = byDepth.find((p) => inside(from, p.dir) && p.json.imports)
      return p ? found(p.dir, mapped(p.json.imports!, spec)) : []
    }
    const name = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/')
    const p = Object.hasOwn(packages, name) ? packages[name] : undefined
    if (!p) return []
    const key = `.${spec.slice(name.length)}`
    const direct = found(p.dir, p.json.exports ? mapped(p.json.exports, key) : [key === '.' ? p.json.module ?? p.json.main ?? 'src/index' : key])
    // Many packages only name their built files, so fall back to the usual source entry.
    return direct.length || key !== '.' ? direct : found(p.dir, ['src/index'])
  }
  const index = new Map(files.map((f, i) => [f, i]))
  const lines = files.map((f) => text.get(f)!.split('\n').length)
  const needs = files.map((f, i) => [...new Set([...importsOf(f, text.get(f)!)].flatMap((s) => resolve(f, s)))].map((x) => index.get(x)).filter((x): x is number => x !== undefined && x !== i))
  return { repo: source.repo, commit: source.commit, date: source.date, files, lines, needs }
}
