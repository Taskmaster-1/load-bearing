import { fetchRepo } from './github'
import type { Repo } from './graph'

export type Reply = { done: number; total: number } | { repo: Repo } | { error: string }
const reply = (r: Reply) => postMessage(r)

onmessage = async (e: MessageEvent<string>) => {
  let last = 0
  try {
    reply({ repo: await fetchRepo(e.data, (done, total) => { if (done === total || performance.now() - last > 80) { last = performance.now(); reply({ done, total }) } }) })
  } catch (error) { reply({ error: error instanceof TypeError ? 'GitHub could not be reached. Check your connection.' : (error as Error).message }) }
}
