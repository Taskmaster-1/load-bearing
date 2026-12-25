import '@fontsource-variable/geist'
import './style.css'
import { canRecord, Clip } from './clip'
import { Engine } from './engine'
import { repoName } from './github'
import { Graph, type Repo } from './graph'
import type { Reply } from './map.worker'
import { plan } from './layout'
import { Stage } from './stage'

const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E
const number = (n: number) => n.toLocaleString('en')
const url = (file: string) => new URL(file, document.baseURI).href
const percent = (x: number) => `${(x * 100).toFixed(1)}%`

const OPENCODE = 'anomalyco/opencode'
/** The box for pasting a repo. Shown under every city, and when something went wrong. */
const TRY = `<form id="try"><label for="repo">Try your own project</label><div><input id="repo" placeholder="github.com/owner/name" autocomplete="off" autocapitalize="off" spellcheck="false"><button>Go</button></div><small id="hint">Any public JavaScript or TypeScript repo</small></form>`
function wireTry() {
  $('try').onsubmit = (e) => {
    e.preventDefault()
    const name = repoName($<HTMLInputElement>('repo').value)
    if (name) location.href = `${location.pathname}?repo=${name}`
    else { $('hint').textContent = 'Paste a link like github.com/owner/name'; $('hint').className = 'off' }
  }
}

function fromGitHub(name: string): Promise<Repo> {
  const panel = $('panel')
  panel.innerHTML = '<h1></h1><progress></progress><p id="say">Asking GitHub for the list of files</p>'
  panel.querySelector('h1')!.textContent = `Building ${name.split('/')[1]}`
  const bar = panel.querySelector('progress')!
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./map.worker.ts', import.meta.url), { type: 'module' })
    worker.onerror = () => reject(new Error('The part that reads the code stopped working.'))
    worker.onmessage = (e: MessageEvent<Reply>) => {
      const r = e.data
      if ('total' in r) { bar.max = r.total; bar.value = r.done; $('say').textContent = r.done < r.total ? `Reading ${number(r.done)} of ${number(r.total)} files` : 'Working out who needs what'; return }
      worker.terminate()
      if ('repo' in r) resolve(r.repo); else reject(new Error(r.error))
    }
    worker.postMessage(name)
  })
}
async function load(): Promise<Repo> {
  const asked = new URLSearchParams(location.search).get('repo'), name = asked === null ? OPENCODE : repoName(asked)
  if (!name) throw new Error(`“${asked}” is not a GitHub repo.`)
  if (name.toLowerCase() !== OPENCODE) return fromGitHub(name)
  const response = await fetch(url('opencode.json'))
  if (!response.ok) throw new Error(`Could not load the map of opencode (${response.status}).`)
  return await response.json() as Repo
}

async function start() {
  const graph = new Graph(await load()), { repo } = graph
  const { plots, districts, size } = plan(repo)
  const engine = await Engine.open(url('collapse.wasm'), graph, plots, innerWidth < 760 ? 40000 : 90000)
  const canvas = $<HTMLCanvasElement>('stage')
  const stage = new Stage(canvas, engine, size, districts)
  const short = repo.repo.split('/')[1], fragile = graph.smallest()
  /** A file's name, with its folder when the name alone says nothing. */
  const base = (i: number) => {
    const parts = repo.files[i].split('/'), name = parts.pop()!, folder = parts.filter((p) => p !== 'src').pop()
    return /^(index|mod|main)\./.test(name) && folder ? `${folder}/${name}` : name
  }
  const lines = (i: number) => `${number(repo.lines[i])} ${repo.lines[i] === 1 ? 'line' : 'lines'}`

  let knocked = -1, shown = -1, wait = 0, done = false
  let clip: Clip | null = null, tail = 0
  const panel = $('panel'), tip = $('tip')
  const text = (selector: string, value: string) => { panel.querySelector(selector)!.textContent = value }

  function intro() {
    stage.mark(fragile, graph.falls(fragile))
    stage.dim(false)
    panel.innerHTML = `<h1></h1><p id="say"></p><button class="big" id="go"></button>${TRY}<h2>Worst files to lose</h2><ol id="worst"></ol><p class="fine"></p>`
    wireTry()
    text('h1', graph.share(fragile) >= 0.1 && repo.lines[fragile] <= 60 ? `One small file is holding up ${short}` : `What is holding up ${short}?`)
    text('#say', `Every tower is a file in ${repo.repo}. Take one away, and every file that needs it falls too.`)
    text('#go', `Knock out ${base(fragile)}`)
    $('go').insertAdjacentHTML('beforeend', `<small>${lines(fragile)} long. It’s under the beam.</small>`)
    $('go').onclick = () => knock(fragile)
    list()
    text('.fine', `${number(graph.n)} source files at commit ${repo.commit}. Tests, type-only imports and imports that load on demand are left out. Not connected to the ${short} team.`)
  }
  function list() {
    $('worst').innerHTML = graph.worst(5).map((i) => `<li><button data-file="${i}"><span></span><b>${percent(graph.share(i))}</b></button></li>`).join('')
    $('worst').querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
      b.querySelector('span')!.textContent = base(Number(b.dataset.file))
      b.onclick = () => choose(Number(b.dataset.file))
    })
  }
  /** Shows what would fall, before anything does. */
  function choose(i: number) {
    tip.hidden = true
    stage.mark(i, graph.falls(i))
    stage.dim(true)
    stage.look(null)
    panel.innerHTML = `<h1></h1><p id="say"></p><button class="big" id="go">Knock it out</button><button class="link" id="back">Back</button>`
    text('h1', base(i))
    const n = graph.load[i]
    text('#say', n ? `${repo.files[i]}, ${lines(i)}. ${number(n)} ${n === 1 ? 'file needs' : 'files need'} it. They are lit up.` : `${repo.files[i]}, ${lines(i)}. Nothing else needs it, so only this one would fall.`)
    $('go').onclick = () => knock(i)
    $('back').onclick = () => { stage.look(null); intro() }
  }
  function knock(i: number) {
    knocked = i
    done = false
    shown = -1
    tip.hidden = true
    stage.mark(i, [])
    stage.dim(true)
    stage.spin(false)
    stage.look(plots[i], 2.6)
    wait = 1.5
    history.replaceState(null, '', `#${repo.files[i]}`)
    panel.innerHTML = `<h1></h1><div class="count"><b id="down">0</b><span id="unit"></span></div><p id="say"></p><div class="row" id="acts" hidden><button id="again">Rebuild</button><button id="copy">Copy link</button>${canRecord() ? '<button id="film">Save video</button>' : ''}</div>`
    text('h1', `${base(i)} is gone`)
    text('#say', `${lines(i)} deleted.`)
    $('again').onclick = rebuild
    const film = document.getElementById('film')
    if (film) film.onclick = record
    $('copy').onclick = async () => {
      try { await navigator.clipboard.writeText(location.href); $('copy').textContent = 'Copied' } catch { $('copy').textContent = 'Copying was blocked' }
      setTimeout(() => { const b = document.getElementById('copy'); if (b) b.textContent = 'Copy link' }, 1600)
    }
  }
  /** Puts the city back, and films the same file going down. */
  async function record() {
    await document.fonts.ready
    const i = knocked
    engine.reset()
    stage.rebuild()
    stage.setBare(true)
    knock(i)
    tail = 2.6
    clip = new Clip(canvas)
    document.body.classList.add('recording')
    $('rec').hidden = false
    clip.start()
  }
  function stopRecording() {
    clip = null
    document.body.classList.remove('recording')
    $('rec').hidden = true
    stage.setBare(false)
  }
  async function save(made: Clip) {
    stopRecording()
    try {
      const file = await made.finish(), link = document.createElement('a')
      link.href = URL.createObjectURL(file)
      link.download = file.name
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 60000)
    } catch (e) { text('#say', `The video could not be saved: ${(e as Error).message}`) }
  }
  $('rec').onclick = () => { clip?.cancel(); stopRecording() }
  function rebuild() {
    engine.reset()
    stage.rebuild()
    knocked = -1
    history.replaceState(null, '', location.pathname + location.search)
    stage.look(null)
    stage.spin(true)
    intro()
  }

  let down: { x: number; y: number } | null = null, hovered = -1
  canvas.onpointerdown = (e) => { down = { x: e.clientX, y: e.clientY }; tip.hidden = true }
  canvas.onpointermove = (e) => {
    if (e.buttons || knocked >= 0) { canvas.style.cursor = ''; return }
    const i = stage.pick(e.clientX, e.clientY)
    canvas.style.cursor = i >= 0 ? 'pointer' : ''
    tip.hidden = i < 0
    if (i < 0) return
    if (i !== hovered) {
      hovered = i
      tip.innerHTML = '<b></b><span></span>'
      tip.children[0].textContent = repo.files[i]
      tip.children[1].textContent = graph.load[i] ? `${number(graph.load[i])} ${graph.load[i] === 1 ? 'file needs' : 'files need'} it` : 'Nothing else needs it'
    }
    tip.style.left = `${Math.min(e.clientX + 16, innerWidth - tip.offsetWidth - 12)}px`
    tip.style.top = `${Math.max(8, e.clientY - 58)}px`
  }
  canvas.onpointerleave = () => { tip.hidden = true }
  canvas.onpointerup = (e) => {
    const still = down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6
    down = null
    if (!still || knocked >= 0) return
    const i = stage.pick(e.clientX, e.clientY)
    if (i >= 0) choose(i)
  }

  let last = performance.now()
  function frame(now: number) {
    const dt = Math.min(0.1, (now - last) / 1000)
    last = now
    if (wait > 0) {
      wait -= dt
      if (wait <= 0) { engine.knock(knocked); stage.look(null, 0.42) }
    }
    stage.draw(dt)
    if (knocked >= 0 && !done) {
      const fell = Math.max(0, engine.down - 1), total = graph.load[knocked]
      if (fell !== shown) {
        shown = fell
        $('down').textContent = number(fell)
        $('unit').textContent = fell === 1 ? 'other file fell with it' : 'other files fell with it'
      }
      if (engine.doomed && fell === total) {
        done = true
        const share = graph.share(knocked)
        text('#say', total ? `That is ${percent(share)} of ${short}, from ${lines(knocked)} of code.` : 'Nothing else needed it. This one was safe to delete.')
        $('acts').hidden = false
      }
    }
    if (clip) {
      const fell = Math.max(0, shown)
      clip.frame({ title: `I deleted one ${number(repo.lines[knocked])}-line file from ${short}`, count: number(fell), label: `other files fell with it${done ? `. That is ${percent(graph.share(knocked))} of ${short}.` : ''}`, small: repo.files[knocked] })
      if (done && (tail -= dt) <= 0) void save(clip)
    }
    requestAnimationFrame(frame)
  }
  intro()
  const linked = repo.files.indexOf(decodeURIComponent(location.hash.slice(1)))
  if (linked >= 0) knock(linked)
  if (import.meta.env.DEV || new URLSearchParams(location.search).has('test')) Object.assign(window, { lb: { engine, stage, graph, knock, fragile } })
  requestAnimationFrame(frame)
}

start().catch((e: Error) => {
  $('panel').innerHTML = `<h1>That didn’t work</h1><p></p>${TRY}<a class="link" href="./">Go to the opencode city</a>`
  $('panel').querySelector('p')!.textContent = /WebGL|WebAssembly/.test(e.message) ? 'This needs a browser with WebGL 2 and WebAssembly.' : e.message
  wireTry()
})
