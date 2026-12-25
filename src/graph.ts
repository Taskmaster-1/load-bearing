/** A repo as the map script writes it. `needs[i]` lists the files that file i imports. */
export type Repo = { repo: string; commit: string; date: string; files: string[]; lines: number[]; needs: number[][] }

/** The imports turned round, so that it is quick to ask who needs a file. */
export class Graph {
  readonly n: number
  /** The files that import file i are deps[start[i]] up to deps[start[i + 1]]. */
  readonly start: Int32Array
  readonly deps: Int32Array
  /** How many files stop loading without each one. */
  readonly load: Int32Array
  readonly repo: Repo
  constructor(repo: Repo) {
    this.repo = repo
    const n = this.n = repo.files.length
    this.start = new Int32Array(n + 1)
    for (const list of repo.needs) for (const j of list) this.start[j + 1]++
    for (let i = 0; i < n; i++) this.start[i + 1] += this.start[i]
    this.deps = new Int32Array(this.start[n])
    const next = this.start.slice()
    repo.needs.forEach((list, i) => { for (const j of list) this.deps[next[j]++] = i })
    this.load = new Int32Array(n)
    const seen = new Int32Array(n).fill(-1), queue = new Int32Array(n)
    for (let i = 0; i < n; i++) this.load[i] = this.reach(i, seen, queue) - 1
  }
  private reach(first: number, seen: Int32Array, queue: Int32Array) {
    let tail = 1
    queue[0] = first
    seen[first] = first
    for (let head = 0; head < tail; head++) {
      const i = queue[head]
      for (let k = this.start[i]; k < this.start[i + 1]; k++) {
        const j = this.deps[k]
        if (seen[j] !== first) { seen[j] = first; queue[tail++] = j }
      }
    }
    return tail
  }
  /** Every file that falls with this one, itself included. */
  falls(i: number) {
    const queue = new Int32Array(this.n)
    return queue.subarray(0, this.reach(i, new Int32Array(this.n).fill(-1), queue))
  }
  share(i: number) { return this.load[i] / Math.max(1, this.n - 1) }
  worst(count: number) { return Array.from(this.load.keys()).sort((a, b) => this.load[b] - this.load[a]).slice(0, count) }
  /** The surprising one: a tiny file that a lot rests on. */
  smallest() {
    const best = this.load[this.worst(1)[0]]
    return Array.from(this.load.keys()).filter((i) => this.load[i] > best * 0.8).reduce((a, b) => (this.repo.lines[b] < this.repo.lines[a] ? b : a))
  }
}
