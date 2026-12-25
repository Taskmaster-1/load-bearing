const TYPES = ['video/mp4;codecs=avc1.4d0028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm']
export const canRecord = () => typeof MediaRecorder !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype && TYPES.some((t) => MediaRecorder.isTypeSupported(t))

export type Caption = { title: string; small: string; count: string; label: string }

/** Copies each finished frame onto a video-sized canvas, with the words drawn over it. */
export class Clip {
  private canvas = document.createElement('canvas')
  private draw: CanvasRenderingContext2D
  private recorder: MediaRecorder
  private parts: Blob[] = []
  private type = TYPES.find((t) => MediaRecorder.isTypeSupported(t))!

  constructor(private source: HTMLCanvasElement) {
    const tall = innerHeight > innerWidth
    this.canvas.width = tall ? 1080 : 1920
    this.canvas.height = tall ? 1920 : 1080
    this.draw = this.canvas.getContext('2d')!
    this.recorder = new MediaRecorder(this.canvas.captureStream(60), { mimeType: this.type, videoBitsPerSecond: 9_000_000 })
    this.recorder.ondataavailable = (e) => { if (e.data.size) this.parts.push(e.data) }
  }
  start() { this.recorder.start(500) }
  frame(c: Caption) {
    const { draw: g, canvas, source } = this, w = canvas.width, h = canvas.height
    const scale = Math.max(w / source.width, h / source.height)
    const sw = w / scale, sh = h / scale
    g.drawImage(source, (source.width - sw) / 2, (source.height - sh) / 2, sw, sh, 0, 0, w, h)
    const font = (size: number, weight = 500) => { g.font = `${weight} ${size}px 'Geist Variable', system-ui, sans-serif` }
    const m = 72
    g.textBaseline = 'alphabetic'
    // Darken behind the words, so that they read over fire and dust.
    const shade = (y0: number, y1: number) => { const f = g.createLinearGradient(0, y0, 0, y1); f.addColorStop(0, 'rgb(9 10 14 / .85)'); f.addColorStop(1, 'rgb(9 10 14 / 0)'); g.fillStyle = f; g.fillRect(0, Math.min(y0, y1), w, Math.abs(y1 - y0)) }
    shade(0, 330)
    shade(h, h - 400)
    g.fillStyle = '#f1efea'; font(68)
    this.wrap(c.title, w - m * 2).forEach((l, i) => g.fillText(l, m, m + 58 + i * 76))
    font(230, 300); g.fillStyle = '#ff7a45'; g.fillText(c.count, m - 10, h - m - 74)
    font(44); g.fillStyle = '#f1efea'; g.fillText(c.label, m, h - m)
    font(32, 400); g.fillStyle = '#a3a7b1'
    if (w > h) { g.textAlign = 'right'; g.fillText(c.small, w - m, h - m); g.textAlign = 'left' }
  }
  private wrap(text: string, max: number) {
    const lines = ['']
    for (const word of text.split(' ')) {
      const next = `${lines[lines.length - 1]} ${word}`.trim()
      if (this.draw.measureText(next).width > max) lines.push(word); else lines[lines.length - 1] = next
    }
    return lines
  }
  finish(): Promise<File> {
    return new Promise((resolve, reject) => {
      this.recorder.onerror = () => reject(new Error('The browser stopped recording.'))
      this.recorder.onstop = () => {
        const type = this.type.split(';')[0]
        if (!this.parts.length) reject(new Error('The recording came out empty.'))
        else resolve(new File(this.parts, `load-bearing.${type.endsWith('mp4') ? 'mp4' : 'webm'}`, { type }))
      }
      this.recorder.stop()
    })
  }
  cancel() { if (this.recorder.state !== 'inactive') this.recorder.stop() }
}
