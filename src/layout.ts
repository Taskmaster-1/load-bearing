import type { Repo } from './graph'

export type Plot = { x: number; z: number; w: number; d: number; h: number }
type Box = { x: number; z: number; w: number; d: number }

/** Splits a rectangle between weights so that every piece stays close to square. */
function squarify(items: { weight: number }[], box: Box, place: (i: number, b: Box) => void) {
  const order = items.map((_, i) => i).sort((a, b) => items[b].weight - items[a].weight)
  let left = order.reduce((s, i) => s + items[i].weight, 0), at = 0
  let { x, z, w, d } = box
  while (at < order.length) {
    const long = Math.max(w, d), short = Math.min(w, d), area = w * d
    let row = 0, count = 0, worst = Infinity
    while (at + count < order.length) {
      const sum = row + items[order[at + count]].weight, thick = (sum / left) * long
      let bad = 0
      for (let k = 0; k <= count; k++) { const s = ((items[order[at + k]].weight / left) * area) / thick; bad = Math.max(bad, s / thick, thick / s) }
      if (bad > worst) break
      worst = bad; row = sum; count++
    }
    const thick = (row / left) * long
    let run = 0
    for (let k = 0; k < count; k++) {
      const i = order[at + k], s = (items[i].weight / row) * short
      place(i, w >= d ? { x, z: z + run, w: thick, d: s } : { x: x + run, z, w: s, d: thick })
      run += s
    }
    if (w >= d) { x += thick; w -= thick } else { z += thick; d -= thick }
    left -= row; at += count
  }
}

const group = (ids: number[], key: (i: number) => string) => {
  const m = new Map<string, number[]>()
  for (const i of ids) { const k = key(i), list = m.get(k); if (list) list.push(i); else m.set(k, [i]) }
  return [...m].map(([name, list]) => ({ name, list, weight: list.length + 1.5 }))
}
export type District = Box & { name: string; files: number }

/** Lays a repo out as a city: packages are districts, folders are blocks, and files are towers. */
export function plan(repo: Repo): { plots: Plot[]; districts: District[]; size: number } {
  const size = Math.max(9, Math.sqrt(repo.files.length) * 1.75)
  const plots: Plot[] = [], districts: District[] = []
  const parts = repo.files.map((f) => f.split('/'))
  const deep = parts.filter((p) => p.length > 2).length > parts.length / 2 ? 2 : 1
  const towns = group(Array.from(parts.keys()), (i) => parts[i].slice(0, Math.min(deep, parts[i].length - 1)).join('/'))
  squarify(towns, { x: -size / 2, z: -size / 2, w: size, d: size }, (t, outer) => {
    const town = towns[t], b = inset(outer, Math.min(0.75, outer.w * 0.1, outer.d * 0.1))
    districts.push({ ...b, name: town.name || repo.repo, files: town.list.length })
    const blocks = group(town.list, (i) => parts[i].slice(0, -1).slice(0, deep + 3).join('/'))
    squarify(blocks, b, (k, plot) => {
      const inner = inset(plot, Math.min(0.24, plot.w * 0.08, plot.d * 0.08)), list = blocks[k].list
      const across = Math.max(1, Math.round(Math.sqrt((list.length * inner.w) / inner.d))), down = Math.ceil(list.length / across)
      const cw = inner.w / across, cd = inner.d / down
      list.forEach((i, j) => {
        const row = Math.floor(j / across), inRow = row === down - 1 ? list.length - row * across : across
        const wide = inner.w / inRow
        plots[i] = {
          x: inner.x + ((j % across) + 0.5) * wide, z: inner.z + (row + 0.5) * cd,
          w: Math.min(1.5, Math.min(wide, cw * 1.6, cd * 1.8) * 0.8), d: Math.min(1.5, cd * 0.8, wide * 1.45),
          h: Math.max(0.35, Math.min(13, Math.sqrt(repo.lines[i]) * 0.24)),
        }
      })
    })
  })
  return { plots, districts, size }
}
const inset = (b: Box, by: number): Box => ({ x: b.x + by, z: b.z + by, w: b.w - by * 2, d: b.d - by * 2 })
