import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { POSE, type Engine } from './engine'
import type { District } from './layout'

const PUFFS = 5000
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches

const uniforms = { marks: { value: null as THREE.DataTexture | null }, wide: { value: 1 }, time: { value: 0 }, dim: { value: 0 } }

/** Every piece is one box, placed by the pose the physics wrote. */
const PLACE = `
  attribute vec4 pose; attribute vec4 turn; attribute vec4 size;
  vec3 spin(vec3 v) { return v + 2. * cross(turn.xyz, cross(turn.xyz, v) + turn.w * v); }`
function material() {
  const m = new THREE.MeshStandardMaterial({ color: '#6d717b', roughness: 0.85, metalness: 0.05 })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uMarks: uniforms.marks, uWide: uniforms.wide, uTime: uniforms.time, uDim: uniforms.dim })
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>${PLACE}
        uniform sampler2D uMarks; uniform float uWide;
        varying vec3 vBox; varying vec3 vFace; varying float vHeat; varying vec2 vMark; varying float vSeed; varying float vPiece;`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = spin(normal);')
      .replace('#include <begin_vertex>', `vec3 transformed = pose.xyz + spin(position * size.xyz);
        vBox = (position + .5) * size.xyz; vFace = normal; vHeat = pose.w;
        vMark = texture2D(uMarks, vec2((mod(size.w, uWide) + .5) / uWide, (floor(size.w / uWide) + .5) / uWide)).rg;
        vSeed = fract(sin(size.w * 12.98) * 43758.54); vPiece = fract(sin(float(gl_InstanceID) * 7.31) * 9531.7);`)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vBox; varying vec3 vFace; varying float vHeat; varying vec2 vMark; varying float vSeed; varying float vPiece;
        uniform float uTime; uniform float uDim;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb *= .75 + vSeed * .4;
        if (vHeat > 0.) diffuseColor.rgb = mix(diffuseColor.rgb * (.45 + vPiece * .5), vec3(.5, .2, .1), vHeat * .5);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        vec3 ember = vec3(1., .2, .035);
        if (vHeat <= 0. && abs(vFace.y) < .5) {
          vec2 w = vec2(abs(vFace.x) > .5 ? vBox.z : vBox.x, vBox.y) / vec2(.105, .14), px = fwidth(w);
          // Fewer, larger windows from far away, so that lights stay crisp points.
          float coarse = exp2(ceil(max(0., log2(max(px.x, px.y) * 2.)))); w /= coarse; px /= coarse;
          vec2 id = floor(w), f = fract(w), e = max(px, vec2(.05));
          vec2 edge = smoothstep(vec2(.2) - e, vec2(.2) + e, f) * (1. - smoothstep(vec2(.8) - e, vec2(.8) + e, f));
          float who = fract(sin(dot(id + vFace.xz * 3., vec2(41.3, 289.1)) + vPiece * 97.) * 9438.5);
          float on = edge.x * edge.y * step(.72, who);
          // Windows on whatever would fall turn red; the rest stay warm white.
          vec3 lamp = mix(mix(vec3(1., .58, .26), vec3(1., .84, .6), who), vec3(1., .16, .03) * 2.2, vMark.r);
          totalEmissiveRadiance += lamp * on * (1. - uDim * .45) * 1.5;
        }
        // Everything resting on the file you point at glows; the file itself burns brighter.
        if (vHeat <= 0.) totalEmissiveRadiance += ember * (vMark.r * .2 + vMark.g * (2.6 + sin(uTime * 4.) * .8));
        totalEmissiveRadiance += ember * (vHeat * vHeat * 2.1 + step(.0001, vHeat) * step(.8, vPiece) * (.5 + .3 * sin(uTime * 1.3 + vPiece * 90.)));`)
  }
  return m
}
function shadowMaterial() {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>${PLACE}`).replace('#include <begin_vertex>', 'vec3 transformed = pose.xyz + spin(position * size.xyz);')
  }
  return m
}

/** Soft dust that rolls out from the foot of every tower as it drops. */
class Dust {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>
  private next = 0
  private from: THREE.InstancedBufferAttribute
  private way: THREE.InstancedBufferAttribute
  constructor() {
    const g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3))
    g.setIndex([0, 1, 2, 1, 3, 2])
    this.from = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4).fill(-99), 4)
    this.way = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4)
    g.setAttribute('origin', this.from); g.setAttribute('way', this.way)
    g.instanceCount = PUFFS
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uTime: uniforms.time },
      vertexShader: `attribute vec4 origin; attribute vec4 way; uniform float uTime; varying vec2 vAt; varying float vAge; varying float vHot;
        void main() {
          float t = uTime - origin.w; vAge = clamp(t / 5., 0., 1.); vAt = position.xy; vHot = exp(-t * 1.6);
          vec3 p = origin.xyz + way.xyz * (1. - exp(-t * 1.1));
          float s = t < 0. || t > 5. ? 0. : way.w * (.5 + 1.7 * (1. - exp(-t * 1.3)));
          vec4 v = modelViewMatrix * vec4(p, 1.);
          float a = way.x * 2.; v.xy += mat2(cos(a), sin(a), -sin(a), cos(a)) * position.xy * s;
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: `varying vec2 vAt; varying float vAge; varying float vHot;
        void main() {
          float r = length(vAt); if (r > 1.) discard;
          float lump = .75 + .25 * sin(vAt.x * 5. + vAt.y * 3.) * sin(vAt.y * 6. - vAt.x * 2.);
          gl_FragColor = vec4(mix(vec3(.12, .115, .12), vec3(.85, .27, .08), vHot * .8), pow(1. - r, 1.5) * lump * .3 * smoothstep(0., .06, vAge) * pow(1. - vAge, 1.4));
        }`,
    }))
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 2
  }
  puff(x: number, z: number, wide: number, tall: number, now: number, count: number) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, out = wide * (1.2 + Math.random() * 1.6), k = this.next = (this.next + 1) % PUFFS
      this.from.setXYZW(k, x, 0.3 + Math.random() * tall * 0.4, z, now + Math.random() * 0.35)
      this.way.setXYZW(k, Math.cos(a) * out, 0.4 + Math.random() * 0.9, Math.sin(a) * out, wide * 0.9 + Math.min(1.6, tall * 0.16))
    }
    this.from.needsUpdate = this.way.needsUpdate = true
  }
  clear() { (this.from.array as Float32Array).fill(-99); this.from.needsUpdate = true }
}

export class Stage {
  readonly camera = new THREE.PerspectiveCamera(24, 1, 1, 2000)
  readonly controls: OrbitControls
  private scene = new THREE.Scene()
  private renderer: THREE.WebGLRenderer
  private composer: EffectComposer
  private dust = new Dust()
  private poses: THREE.InstancedInterleavedBuffer
  private marks: THREE.DataTexture
  private flash = new THREE.PointLight('#ff6a2a', 0, 60, 1.6)
  private fallen: Uint8Array
  /** A shaft of light over the chosen file, because it can be very small. */
  private beam = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 1, 8, 1, true).translate(0, 0.5, 0), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: 'varying float vY; void main() { vY = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: 'varying float vY; void main() { gl_FragColor = vec4(vec3(1., .3, .07) * 2.4, pow(1. - vY, 1.4)); }',
  }))
  private aim: { target: THREE.Vector3; distance: number; phi: number; speed: number } | null = null
  private shake = 0
  private left = 0
  private engine: Engine
  private slow = 0
  private bare = false

  constructor(canvas: HTMLCanvasElement, engine: Engine, readonly size: number, districts: District[]) {
    this.engine = engine
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.25
    this.renderer.shadowMap.enabled = true
    this.scene.background = new THREE.Color('#090a0e')
    this.scene.fog = new THREE.Fog('#090a0e', size * 2.6, size * 6)

    const n = engine.graph.n, wide = Math.ceil(Math.sqrt(n))
    this.marks = new THREE.DataTexture(new Uint8Array(wide * wide * 4), wide, wide)
    this.marks.needsUpdate = true
    uniforms.marks.value = this.marks
    uniforms.wide.value = wide
    this.fallen = new Uint8Array(n)

    const g = new THREE.InstancedBufferGeometry(), box = new THREE.BoxGeometry(1, 1, 1)
    g.index = box.index
    g.setAttribute('position', box.attributes.position)
    g.setAttribute('normal', box.attributes.normal)
    this.poses = new THREE.InstancedInterleavedBuffer(engine.poses, POSE).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedInterleavedBuffer
    g.setAttribute('pose', new THREE.InterleavedBufferAttribute(this.poses, 4, 0))
    g.setAttribute('turn', new THREE.InterleavedBufferAttribute(this.poses, 4, 4))
    g.setAttribute('size', new THREE.InstancedBufferAttribute(engine.sizes, 4))
    g.instanceCount = engine.pieces
    const city = new THREE.Mesh(g, material())
    city.customDepthMaterial = shadowMaterial()
    city.castShadow = city.receiveShadow = true
    city.frustumCulled = false

    const flat = (w: number, d: number, y: number, color: string, x = 0, z = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.4, d), new THREE.MeshStandardMaterial({ color, roughness: 0.95 }))
      m.position.set(x, y - 0.2, z)
      m.receiveShadow = true
      this.scene.add(m)
    }
    flat(size * 30, size * 30, -0.75, '#0b0c11')
    flat(size + 2, size + 2, -0.05, '#17191f')
    for (const d of districts) flat(d.w, d.d, 0, '#22252d', d.x + d.w / 2, d.z + d.d / 2)

    const sun = new THREE.DirectionalLight('#aebfe6', 1.7)
    sun.position.set(-size * 0.7, size * 0.9, size * 0.25)
    sun.castShadow = true
    sun.shadow.mapSize.set(4096, 4096)
    Object.assign(sun.shadow.camera, { left: -size * 0.75, right: size * 0.75, top: size * 0.75, bottom: -size * 0.75, near: 1, far: size * 3 })
    sun.shadow.bias = -0.0006
    sun.shadow.normalBias = 0.04
    this.scene.add(city, sun, new THREE.HemisphereLight('#5d6b92', '#1a1512', 1.0), this.flash, this.dust.mesh, this.beam)
    const slim = Math.min(1, 0.35 + size / 90)
    this.beam.scale.set(slim, Math.min(26, size * 0.6 + 6), slim)

    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enableDamping = true
    this.controls.maxPolarAngle = 1.42
    this.controls.minDistance = 8
    this.controls.maxDistance = size * 5
    this.controls.autoRotate = !calm
    this.controls.autoRotateSpeed = 0.35
    // Whoever takes hold of the camera keeps it.
    this.controls.addEventListener('start', () => { this.aim = null; this.controls.autoRotate = false })

    this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 2 }))
    this.composer.addPass(new RenderPass(this.scene, this.camera))
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.38, 0.5, 0.75))
    this.composer.addPass(new OutputPass())
    this.resize()
    addEventListener('resize', () => this.resize())
    this.camera.position.setFromSphericalCoords(this.fit() * 1.0, 1.02, 0.7)
    this.controls.target.set(0, 0, 0)
  }
  private resize() {
    const w = innerWidth, h = innerHeight
    this.renderer.setSize(w, h, false)
    this.composer.setPixelRatio(this.renderer.getPixelRatio())
    this.composer.setSize(w, h)
    this.camera.aspect = w / h
    // Keep the city clear of the text on the left.
    this.left = w > 760 && !this.bare ? 370 : 0
    this.camera.setViewOffset(w, h, -this.left / 2, w > 760 && !this.bare ? 0 : -h * 0.1, w, h)
    this.camera.updateProjectionMatrix()
  }
  /** Centres the city for a video, with nothing beside it. */
  setBare(on: boolean) { this.bare = on; this.resize() }
  private fit() {
    const half = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)), across = (innerWidth - this.left) / innerHeight
    return Math.max((this.size * 0.74) / (half * across), (this.size * 0.5) / half, 36)
  }
  /** Starts close to one tower, or shows the whole city. */
  look(at: { x: number; z: number } | null, speed = 1.6) {
    this.aim = at
      ? { target: new THREE.Vector3(at.x, 1, at.z), distance: Math.min(34, this.fit() * 0.75), phi: 1.12, speed }
      : { target: new THREE.Vector3(0, 0, 0), distance: this.fit(), phi: 1.02, speed }
  }
  spin(on: boolean) { this.controls.autoRotate = on && !calm }
  /** Lights up one file in ember, and everything that rests on it more softly. */
  mark(first: number, falls: ArrayLike<number>) {
    const data = this.marks.image.data as Uint8Array
    data.fill(0)
    for (let i = 0; i < falls.length; i++) data[falls[i] * 4] = 255
    this.beam.visible = first >= 0
    if (first >= 0) this.beam.position.set(this.engine.plots[first].x, 0, this.engine.plots[first].z)
    if (first >= 0) { data[first * 4] = 0; data[first * 4 + 1] = 255 }
    this.marks.needsUpdate = true
  }
  dim(on: boolean) { uniforms.dim.value = on ? 1 : 0 }
  rebuild() { this.fallen.fill(0); this.dust.clear(); this.poses.needsUpdate = true; this.flash.intensity = 0 }
  /** The tower under a point on the screen, or -1. */
  pick(x: number, y: number) {
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2), this.camera)
    const { origin: o, direction: d } = ray.ray
    let best = Infinity, found = -1
    this.engine.plots.forEach((p, i) => {
      if (this.engine.state(i) !== 0) return
      // Slightly wider than drawn, because small files are hard to hit.
      const w = p.w / 2 + 0.12, e = p.d / 2 + 0.12
      const ax = (p.x - w - o.x) / d.x, bx = (p.x + w - o.x) / d.x, ay = -o.y / d.y, by = (p.h - o.y) / d.y, az = (p.z - e - o.z) / d.z, bz = (p.z + e - o.z) / d.z
      const near = Math.max(Math.min(ax, bx), Math.min(ay, by), Math.min(az, bz)), far = Math.min(Math.max(ax, bx), Math.max(ay, by), Math.max(az, bz))
      if (near <= far && far > 0 && near < best) { best = near; found = i }
    })
    return found
  }
  /** Where the top of a tower is on the screen. */
  where(i: number) {
    const p = this.engine.plots[i], v = new THREE.Vector3(p.x, p.h, p.z).project(this.camera)
    return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight }
  }
  draw(dt: number) {
    uniforms.time.value += dt
    const { engine } = this, now = uniforms.time.value
    if (engine.advance(dt)) this.poses.needsUpdate = engine.doomed > 0
    if (engine.doomed) {
      engine.plots.forEach((p, i) => {
        if (this.fallen[i] || engine.state(i) !== 2) return
        this.fallen[i] = 1
        const first = engine.down === 1
        this.dust.puff(p.x, p.z, Math.max(0.7, (p.w + p.d) / 2) * (first ? 2 : 1), p.h, now, first ? 26 : engine.doomed > 1200 ? 3 : 4)
        this.shake = Math.min(1, this.shake + (first ? 0.7 : 0.012 + p.h * 0.002))
        if (first) { this.beam.visible = false; this.flash.position.set(p.x, 3, p.z); this.flash.intensity = 900 }
      })
    }
    this.flash.intensity *= Math.exp(-dt * 2.2)
    this.shake *= Math.exp(-dt * 2.4)
    if (this.aim) {
      const { aim, camera, controls } = this, k = 1 - Math.exp(-dt * aim.speed)
      controls.target.lerp(aim.target, k)
      const arm = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target))
      arm.radius += (aim.distance - arm.radius) * k
      arm.phi += (aim.phi - arm.phi) * k
      camera.position.setFromSpherical(arm).add(controls.target)
      if (Math.abs(arm.radius - aim.distance) < 0.1) this.aim = null
    }
    this.controls.update(dt)
    const still = this.camera.position.clone()
    if (this.shake > 0.004 && !calm) {
      const s = this.shake * still.distanceTo(this.controls.target) * 0.0035
      this.camera.position.add(new THREE.Vector3(Math.sin(now * 53) * s, Math.sin(now * 61 + 1) * s, Math.sin(now * 47 + 2) * s))
    }
    this.composer.render(dt)
    this.camera.position.copy(still)
    // Two seconds of stutter means this computer would rather have speed than sharpness.
    this.slow = dt > 0.03 ? this.slow + dt : Math.max(0, this.slow - dt)
    if (this.slow > 2 && this.renderer.getPixelRatio() > 1) { this.slow = 0; this.renderer.setPixelRatio(1); this.resize() }
  }
}
