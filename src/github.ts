import type { Repo } from './graph'
import { isSource, mapRepo } from './map'

/** More towers than this would not fit on the ground the physics uses. */
export const LIMIT = 7000

/** Reads `owner/name` out of whatever was pasted, or returns null. */
export function repoName(text: string): string | null {
  const m = /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/|git@github\.com:)?([\w-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/.exec(text.trim())
  return m && !/^\.+$/.test(m[2]) ? `${m[1]}/${m[2]}` : null
}

async function ask(path: string, name: string) {
  const response = await fetch(`https://api.github.com/repos/${path}`)
  if (response.ok) return response.json()
  if (response.status === 404) throw new Error(`There is no public repo called ${name}.`)
  if (response.status === 409) throw new Error(`${name} is empty.`)
  if (response.status === 403 || response.status === 429) {
    const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000
    const when = reset ? ` Try again after ${new Date(reset).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : ' Try again in an hour.'
    throw new Error(`GitHub only allows a few look-ups an hour from one place, and you have used them up.${when}`)
  }
  throw new Error(`GitHub answered with an error (${response.status}).`)
}

async function read(url: string, tries = 4): Promise<string> {
  for (let i = 1; ; i++) {
    try {
      const response = await fetch(url)
      if (response.ok) return await response.text()
      if (response.status === 404) return ''
      throw new Error(`GitHub stopped sending files (${response.status}). Try again in a few minutes.`)
    } catch (e) {
      if (i === tries) throw e
      await new Promise((r) => setTimeout(r, 400 * 2 ** i))
    }
  }
}

/** Reads a public repo straight from GitHub. The code is not sent anywhere else. */
export async function fetchRepo(name: string, progress: (done: number, total: number) => void): Promise<Repo> {
  const head = await ask(`${name}/commits/HEAD`, name) as { sha: string; commit: { committer: { date: string } } }
  const tree = await ask(`${name}/git/trees/${head.sha}?recursive=1`, name) as { truncated: boolean; tree: { path: string; mode: string; type: string }[] }
  if (tree.truncated) throw new Error(`${name} has too many files for GitHub to list at once.`)
  const paths = tree.tree.filter((f) => f.type === 'blob' && f.mode !== '120000').map((f) => f.path)
  const count = paths.filter(isSource).length
  if (count < 3) throw new Error(`${name} has almost no JavaScript or TypeScript in it, and that is all this can read so far.`)
  if (count > LIMIT) throw new Error(`${name} has ${count.toLocaleString('en')} source files. The city has room for ${LIMIT.toLocaleString('en')}.`)
  const base = `https://raw.githubusercontent.com/${name}/${head.sha}/`
  return mapRepo({ repo: name, commit: head.sha.slice(0, 8), date: head.commit.committer.date.slice(0, 10), paths, progress, read: (f) => read(base + f.split('/').map(encodeURIComponent).join('/')) })
}
