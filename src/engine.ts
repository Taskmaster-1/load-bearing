// The bridge to the Blood physics. Layouts here mirror engine/types.blood.
import type { Graph } from './graph'
import type { Plot } from './layout'

const GRID = 320, TOWER = 10, MOVE = 10
export const POSE = 8
const S = { time: 0, doomed: 1, down: 2, moving: 3, settled: 4, wave: 5 } as const
type Fn = (...args: number[]) => number
type Slice = readonly [number, number]
const STEP = 1 / 60

export class Engine {
  readonly pieces: number
  readonly graph: Graph
  readonly plots: Plot[]
  /** Position, heat and rotation of every piece, straight from the engine's memory. */
  readonly poses: Float32Array
  /** The full size of every piece, and the tower it belongs to. */
  readonly sizes: Float32Array
  readonly states: Int32Array
  private e: Record<string, Fn> & { memory: WebAssembly.Memory }
  private sim: Int32Array
  private clock: Float32Array
  private at: Record<'sim' | 'towers' | 'poses' | 'moves' | 'heap' | 'solid' | 'start' | 'deps' | 'queue', Slice>
  private fresh: Uint8Array
  private span: [number, number]
  private spare = 0

  static async open(url: string, graph: Graph, plots: Plot[], limit: number) {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Could not load the physics (${response.status}).`)
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer())
    return new Engine(instance, graph, plots, limit)
  }
  private constructor(instance: WebAssembly.Instance, graph: Graph, plots: Plot[], limit: number) {
    this.graph = graph
    this.plots = plots
    this.e = instance.exports as typeof this.e
    this.e.__wasm_call_ctors?.()
    // Pick the piece size that keeps the whole city within the limit.
    let unit = 0.42
    const cut = (p: Plot) => [Math.max(1, Math.round(p.w / unit)), Math.max(1, Math.round(p.h / unit)), Math.max(1, Math.round(p.d / unit))]
    const total = () => plots.reduce((s, p) => { const [a, b, c] = cut(p); return s + a * b * c }, 0)
    while (total() > limit) unit *= 1.06
    const n = plots.length, pieces = this.pieces = total(), cells = GRID * GRID
    const slice = (count: number, words: number): Slice => {
      const p = this.e.blood_alloc(count * words * 4, 16) >>> 0
      if (!p) throw new Error('The physics ran out of memory.')
      return [p, count]
    }
    // Allocate everything first: growing the memory would detach the views made below.
    const at = this.at = {
      sim: slice(1, 6), towers: slice(n, TOWER), poses: slice(pieces, POSE), moves: slice(pieces, MOVE), heap: slice(cells, 1), solid: slice(cells, 1),
      start: slice(n + 1, 1), deps: slice(Math.max(1, graph.deps.length), 1), queue: slice(n, 1),
    }
    const { buffer } = this.e.memory
    this.sim = new Int32Array(buffer, at.sim[0], 6)
    this.clock = new Float32Array(buffer, at.sim[0], 1)
    this.poses = new Float32Array(buffer, at.poses[0], pieces * POSE)
    this.states = new Int32Array(buffer, at.towers[0], n * TOWER)
    this.sizes = new Float32Array(pieces * 4)
    new Int32Array(buffer, at.start[0], n + 1).set(graph.start)
    new Int32Array(buffer, at.deps[0], graph.deps.length).set(graph.deps)
    for (const s of [at.sim, at.heap, at.solid]) new Uint8Array(buffer, s[0], s[1] * (s === at.sim ? 24 : 4)).fill(0)
    const towers = new Float32Array(buffer, at.towers[0], n * TOWER), moves = new Float32Array(buffer, at.moves[0], pieces * MOVE)
    towers.fill(0)
    moves.fill(0)
    let k = 0
    plots.forEach((p, i) => {
      const [a, b, c] = cut(p), w = p.w / a, h = p.h / b, d = p.d / c
      towers.set([p.x, p.z, p.w, p.d, p.h], i * TOWER)
      this.states.set([k, a * b * c, 0], i * TOWER + 5)
      for (let y = 0; y < b; y++) for (let z = 0; z < c; z++) for (let x = 0; x < a; x++, k++) {
        this.poses.set([p.x - p.w / 2 + (x + 0.5) * w, (y + 0.5) * h, p.z - p.d / 2 + (z + 0.5) * d, 0, 0, 0, 0, 1], k * POSE)
        this.sizes.set([w, h, d, i], k * 4)
        moves.set([Math.min(w, h, d) / 2, w * h * d], k * MOVE + 8)
      }
    })
    this.e.lb_stand(...at.towers, n, ...at.solid)
    this.span = [at.sim[0], at.solid[0] + cells * 4]
    this.fresh = new Uint8Array(buffer, this.span[0], this.span[1] - this.span[0]).slice()
  }
  /** Puts every tower back up. */
  reset() { new Uint8Array(this.e.memory.buffer, this.span[0], this.fresh.length).set(this.fresh); this.spare = 0 }
  /** Takes one file away, and returns how many others go with it. */
  knock(file: number) {
    const { sim, towers, start, deps, queue } = this.at
    return this.e.lb_doom(sim[0], ...towers, ...start, ...deps, ...queue, this.graph.n, file) - 1
  }
  /** Fixed steps, so a collapse looks the same on every computer. */
  advance(dt: number) {
    if (!this.doomed) return false
    const { sim, towers, poses, moves, heap, solid } = this.at
    this.spare = Math.min(this.spare + dt, STEP * 4)
    let ran = false
    for (; this.spare >= STEP; this.spare -= STEP, ran = true) this.e.lb_step(sim[0], ...towers, this.graph.n, ...poses, ...moves, this.pieces, ...heap, ...solid, STEP)
    return ran
  }
  get time() { return this.clock[0] }
  get down() { return this.sim[S.down] }
  get doomed() { return this.sim[S.doomed] }
  get moving() { return this.sim[S.moving] }
  get wave() { return this.sim[S.wave] }
  state(tower: number) { return this.states[tower * TOWER + 7] }
}
