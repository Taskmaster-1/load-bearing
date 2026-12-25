// Maps a git clone on this computer, for private repos and for the opencode map that ships with the page.
// Usage: node scripts/map.mjs <folder with a git clone> <owner/name> <output.json>
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { mapRepo } from '../src/map.ts'

const [root, repo, out] = process.argv.slice(2)
if (!out) { console.error('Usage: node scripts/map.mjs <clone> <owner/name> <output.json>'); process.exit(1) }
const git = (...a) => execFileSync('git', a, { cwd: root, maxBuffer: 1e9 }).toString().trim()
const paths = git('-c', 'core.quotepath=off', 'ls-files', '-s').split('\n').filter((l) => !/^1[26]0000/.test(l)).map((l) => l.split('\t')[1])
const map = await mapRepo({ repo, commit: git('rev-parse', '--short=8', 'HEAD'), date: git('log', '-1', '--format=%cs'), paths, read: async (f) => readFileSync(path.join(root, f), 'utf8') })
writeFileSync(out, JSON.stringify(map))
console.log(`${map.files.length} files, ${map.needs.flat().length} imports`)
