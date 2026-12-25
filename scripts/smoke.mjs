// Runs the built physics on the real opencode map, outside a browser.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Graph } from '../src/graph.ts'
import { plan } from '../src/layout.ts'
import { Engine } from '../src/engine.ts'

const here = (p) => new URL(p, import.meta.url)
const wasm = readFileSync(here('../public/collapse.wasm'))
assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(wasm)), [], 'the physics must not need anything from the host')
globalThis.fetch = async () => new Response(wasm)
const graph = new Graph(JSON.parse(readFileSync(here('../public/opencode.json'), 'utf8')))
const { plots, size } = plan(graph.repo)
assert.equal(plots.filter((p) => p && p.w > 0 && p.d > 0 && Number.isFinite(p.x + p.z)).length, graph.n, 'every file has a tower')
const engine = await Engine.open('', graph, plots, 90000)
const pick = graph.smallest()
const show = (i) => `${graph.repo.files[i]} (${graph.repo.lines[i]} lines) takes ${graph.load[i]} others, ${(graph.share(i) * 100).toFixed(1)}%`
console.log(`${graph.n} files, ${engine.pieces} pieces, ${size.toFixed(0)} wide\npick: ${show(pick)}`)
for (const i of graph.worst(6)) console.log(show(i))

const before = engine.poses.slice()
assert.equal(engine.knock(pick), graph.load[pick], 'the engine and the page count the same')
let worst = 0, steps = 0
const began = performance.now()
do { const t = performance.now(); engine.advance(1 / 60 + 1e-9); worst = Math.max(worst, performance.now() - t); steps++ } while ((engine.down < engine.doomed || engine.moving) && steps < 3600)
assert.ok(steps < 3600, `everything comes to rest (${engine.moving} still moving)`)
assert.equal(engine.down, graph.load[pick] + 1)
let top = 0
for (let k = 0; k < engine.pieces; k++) { const y = engine.poses[k * 8 + 1]; assert.ok(Number.isFinite(y) && y >= 0, 'nothing sinks or flies off'); if (engine.poses[k * 8 + 3] > 0) top = Math.max(top, y) }
assert.ok(top < 9, `rubble lies in heaps, not spikes (${top.toFixed(1)})`)
console.log(`fell in ${engine.wave} waves and ${(steps / 60).toFixed(1)}s; ${((performance.now() - began) / steps).toFixed(2)} ms a step, ${worst.toFixed(1)} at worst; highest rubble ${top.toFixed(1)}`)
engine.reset()
assert.deepEqual(engine.poses, before, 'rebuilding puts every piece back')
