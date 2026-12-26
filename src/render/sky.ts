import {
  Color, HalfFloatType, HemisphereLight, Matrix4, Mesh, PCFShadowMap, PMREMGenerator, PerspectiveCamera, PlaneGeometry, Points,
  Scene, ShaderChunk, Vector3,
  WebGLRenderer, type WebGLRenderTarget,
} from 'three'
import {
  BloomEffect, BrightnessContrastEffect, EffectComposer, EffectPass, HueSaturationEffect, RenderPass, SMAAEffect, ToneMappingEffect, ToneMappingMode,
} from 'postprocessing'
import {
  AerialPerspectiveEffect, PrecomputedTexturesLoader, SkyMaterial, StarsGeometry, StarsMaterial,
  SunDirectionalLight, getECIToECEFRotationMatrix, getMoonDirectionECEF, getSunDirectionECEF,
} from '@takram/three-atmosphere'
import type { Frame } from '../world/frame'
import { shared } from './materials'

// 人の目やカメラは青空の青みを補正して見るので、日陰の青さを弱める
ShaderChunk.lights_fragment_end += '\nreflectedLight.indirectDiffuse *= vec3(1.3, 1.02, 0.7);\n'
// 影の計算範囲の端で、影が直線で切れて見えないようにぼかす（最初に出てくるのが PCF 用の関数）
ShaderChunk.shadowmap_pars_fragment = ShaderChunk.shadowmap_pars_fragment.replace(
  'return mix( 1.0, shadow, shadowIntensity );',
  `vec2 toEdge = abs( shadowCoord.xy - 0.5 );
  return mix( 1.0, shadow, shadowIntensity * ( 1.0 - smoothstep( 0.4, 0.5, max( toEdge.x, toEdge.y ) ) ) );`)

/** 太陽・空・大気のかすみ・露出をまとめて扱う */
export class Sky {
  readonly renderer: WebGLRenderer
  readonly composer: EffectComposer
  readonly sun = new SunDirectionalLight({ distance: 8000 })
  sunElevation = 0
  private moonLight = new HemisphereLight(0x8fa8d8, 0x20242c, 0)
  private aerial: AerialPerspectiveEffect
  private skyMat = new SkyMaterial({ groundAlbedo: new Color(0.02, 0.05, 0.08) })
  private stars: Points | null = null
  private envScene = new Scene()
  private envSky = new SkyMaterial({ sun: false, moon: false, groundAlbedo: new Color(0.16, 0.16, 0.13) })
  private pmrem: PMREMGenerator
  private envTarget: WebGLRenderTarget | null = null
  private sunDir = new Vector3()
  private moonDir = new Vector3()
  private envSun = new Vector3()
  private envPos = new Vector3()
  private envAt = -1e9
  private eci = new Matrix4()
  ready = false

  constructor(canvas: HTMLCanvasElement, private scene: Scene, private camera: PerspectiveCamera, private frame: Frame) {
    this.renderer = new WebGLRenderer({
      canvas, antialias: false, stencil: false, depth: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance',
    })
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = PCFShadowMap
    scene.environmentIntensity = 1.8
    this.pmrem = new PMREMGenerator(this.renderer)

    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    this.sun.shadow.camera.near = 100
    this.sun.shadow.camera.far = 16000
    scene.add(this.sun, this.sun.target, this.moonLight)

    for (const [to, mat] of [[scene, this.skyMat], [this.envScene, this.envSky]] as const) {
      const quad = new Mesh(new PlaneGeometry(2, 2), mat)
      quad.frustumCulled = false
      to.add(quad)
    }

    this.composer = new EffectComposer(this.renderer, { frameBufferType: HalfFloatType, multisampling: 0 })
    this.composer.addPass(new RenderPass(scene, camera))
    this.aerial = new AerialPerspectiveEffect(camera, {})
    this.composer.addPass(new EffectPass(camera, this.aerial))
    this.composer.addPass(new EffectPass(camera,
      new BloomEffect({ mipmapBlur: true, luminanceThreshold: 0.12, luminanceSmoothing: 0.08, intensity: 0.35, radius: 0.7 }),
      new ToneMappingEffect({ mode: ToneMappingMode.AGX }),
      // AgX は色が浅めに出るので、写真らしい締まりを足す
      new BrightnessContrastEffect({ contrast: 0.1, brightness: 0 }),
      new HueSaturationEffect({ saturation: 0.2 }),
    ))
    this.composer.addPass(new EffectPass(camera, new SMAAEffect()))
  }

  async load() {
    // 高次散乱の表は光の筋を描くときだけ要るので、読まずに済ませる（3.5MB 減る）
    const [t, starData] = await Promise.all([
      new PrecomputedTexturesLoader({ format: 'exr', higherOrderScattering: false }).setType(this.renderer).loadAsync('atmosphere'),
      fetch('atmosphere/stars.bin').then((r) => r.arrayBuffer()),
    ])
    const starMat = new StarsMaterial({ intensity: 6, pointSize: 1.5 })
    Object.assign(starMat, t)
    this.stars = new Points(new StarsGeometry(starData), starMat)
    this.stars.frustumCulled = false
    this.stars.matrixAutoUpdate = false
    this.scene.add(this.stars)
    Object.assign(this.skyMat, t)
    Object.assign(this.aerial, t)
    Object.assign(this.envSky, t)
    this.sun.transmittanceTexture = t.transmittanceTexture
    this.ready = true
  }

  /** カメラの near を変えたら必ず呼ぶ。後処理側の値が古いままだと、遠景の奥行きが壊れる */
  cameraChanged() {
    for (const p of this.composer.passes) p.mainCamera = this.camera
  }

  setShadowSize(n: number) {
    this.sun.shadow.mapSize.set(n, n)
    this.sun.shadow.map?.dispose()
    ;(this.sun.shadow as any).map = null
  }

  /** ground: 足元の地面の位置, up: その地点の真上（どちらもワールド座標） */
  update(date: Date, ground: Vector3, up: Vector3, agl: number) {
    getSunDirectionECEF(date, this.sunDir)
    getMoonDirectionECEF(date, this.moonDir)
    const rot = this.frame.ecefToWorld
    const sunW = this.sunDir.clone().transformDirection(rot)
    this.sunElevation = Math.asin(Math.max(-1, Math.min(1, sunW.dot(up)))) * (180 / Math.PI)
    const night = Math.min(1, Math.max(0, (2 - this.sunElevation) / 8))
    shared.uNight.value = night

    // 影は見えている範囲に合わせて広げ、ちらつかないよう画素単位で動かす
    const half = Math.min(5000, Math.max(180, agl * 2 + 160))
    const cam = this.sun.shadow.camera
    if (Math.abs(cam.right - half) / half > 0.15) {
      cam.left = cam.bottom = -half
      cam.right = cam.top = half
      cam.updateProjectionMatrix()
      this.sun.shadow.bias = -0.00012
      this.sun.shadow.normalBias = (half / this.sun.shadow.mapSize.x) * 3
    }
    const step = ((cam.right * 2) / this.sun.shadow.mapSize.x) * 16
    this.sun.target.position.set(
      Math.round(ground.x / step) * step, ground.y, Math.round(ground.z / step) * step)
    this.sun.target.updateMatrixWorld()
    this.sun.worldToECEFMatrix.copy(this.frame.worldToECEF)
    this.sun.sunDirection.copy(this.sunDir)
    this.sun.castShadow = agl < 9000 && this.sunElevation > 0.5
    if (this.ready) this.sun.update()
    this.sun.intensity = this.sunElevation > -1 ? 1 : 0

    this.moonLight.position.copy(up)
    this.moonLight.intensity = 0.014 * night
    // 目が暗さに慣れるのをまねて、暗いほど露出を上げる
    this.renderer.toneMappingExposure = 3 + 7 * Math.min(1, Math.max(0, (12 - this.sunElevation) / 14)) + 25 * night

    const a = this.aerial
    a.sunDirection.copy(this.sunDir)
    a.worldToECEFMatrix.copy(this.frame.worldToECEF)
    this.skyMat.sunDirection.copy(this.sunDir)
    this.skyMat.moonDirection.copy(this.moonDir)
    this.skyMat.worldToECEFMatrix.copy(this.frame.worldToECEF)
    if (this.stars) {
      const m = this.stars.material as StarsMaterial
      m.sunDirection.copy(this.sunDir)
      m.worldToECEFMatrix.copy(this.frame.worldToECEF)
      this.stars.visible = this.sunElevation < 4 || agl > 60000
      this.stars.matrix.copy(getECIToECEFRotationMatrix(date, this.eci))
        .premultiply(new Matrix4().extractRotation(rot))
      this.stars.matrixWorldNeedsUpdate = true
    }

    const posE = ground.clone().addScaledVector(up, 20).applyMatrix4(this.frame.worldToECEF)
    // 映り込みの作り直しは重いので、間隔を空け、宇宙近くを移動している間は後回しにする
    const due = performance.now() - this.envAt > 700 && (agl < 50000 || !this.envTarget)
    if (this.ready && due && (this.envSun.distanceTo(this.sunDir) > 0.012 || this.envPos.distanceTo(posE) > 60000)) {
      this.envAt = performance.now()
      this.envSun.copy(this.sunDir)
      this.envPos.copy(posE)
      this.envSky.sunDirection.copy(this.sunDir)
      this.envSky.worldToECEFMatrix.copy(this.frame.worldToECEF)
      const next = this.pmrem.fromScene(this.envScene, 0, 1, 1e5, {
        size: 128, position: ground.clone().addScaledVector(up, 20),
      })
      this.scene.environment = next.texture
      this.envTarget?.dispose()
      this.envTarget = next
    }
  }
}
