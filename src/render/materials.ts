import { Color, DoubleSide, MeshStandardMaterial, Texture, Vector2, Vector3, type IUniform } from 'three'
import { makeNoiseTexture } from './noise'

/** 全マテリアルで共有する値 */
export const shared = {
  uNoise: { value: makeNoiseTexture() } as IUniform<Texture>,
  uTime: { value: 0 },
  uRoads: { value: null } as IUniform<Texture | null>, // 足元の路面の絵
  uTreeFar: { value: 1200 },
  uNight: { value: 0 }, // 0=昼 1=夜（窓明かり）
}

export interface TerrainUniforms {
  uMap: IUniform<Texture | null>
  uTex: IUniform<Vector2> // 画像内の左上
  uTexScale: IUniform<number>
  uSat: IUniform<number>
  uMask: IUniform<Texture | null>
  uMaskOff: IUniform<Vector2>
  uMaskScale: IUniform<number>
  uGrid: IUniform<Vector2> // 全タイル共通の細かい模様の座標
  uGridScale: IUniform<number>
  uNear: IUniform<Vector3> // 路面の絵の中での位置（z=0 なら使わない）
}

const HEAD_V = /* glsl */ `
attribute float aSea;
varying vec2 vTuv; varying float vSea; varying float vViewDist;
void main() {
  vTuv = uv; vSea = aSea;`

export function terrainMaterial(u: TerrainUniforms): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ roughness: 0.95, metalness: 0 })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u, shared)
    s.vertexShader = s.vertexShader
      .replace('void main() {', HEAD_V)
      .replace('#include <project_vertex>', '#include <project_vertex>\nvViewDist = length(mvPosition.xyz);')
    s.fragmentShader = s.fragmentShader
      .replace('void main() {', /* glsl */ `
uniform sampler2D uMap, uMask, uNoise, uRoads;
uniform vec3 uNear;
uniform vec2 uTex, uMaskOff, uGrid;
uniform float uTexScale, uSat, uMaskScale, uGridScale, uTime, uNight;
varying vec2 vTuv; varying float vSea; varying float vViewDist;
float gWater, gRoad;
vec2 gGrid;
void main() {`)
      .replace('#include <map_fragment>', /* glsl */ `
  vec3 c = texture2D(uMap, uTex + vTuv * uTexScale).rgb;
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = max(mix(vec3(lum), c, uSat), 0.0) * 0.85; // 写真には元の日差しが写り込んでいるぶん、少し暗くする
  // 写真に写り込んだ影と計算した影が二重になるので、写真の暗い部分を持ち上げておく
  c *= mix(1.0, clamp(0.17 / (lum + 0.02), 1.0, 2.6), 0.65);
  lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  gGrid = uGrid + vTuv * uGridScale;
  // 低ズームの海岸線は格子が粗くギザギザになるので、遠くでは写真の色をそのまま使う
  gWater = smoothstep(0.6, 1.0, vSea) * (1.0 - 0.85 * smoothstep(1.5e5, 8e5, vViewDist));
  float road = 0.0;
  if (uMaskScale > 0.0) {
    vec3 mk = texture2D(uMask, uMaskOff + vTuv * uMaskScale).rgb;
    gWater = smoothstep(0.35, 0.65, mk.r);
    road = smoothstep(0.35, 0.65, mk.b) * (1.0 - gWater);
  }
  // 近くでは写真の解像度が足りないので、草・土・舗装の細かい模様を足す
  float nearK = 1.0 - smoothstep(40.0, 420.0, vViewDist);
  if (nearK > 0.0) {
    vec4 n0 = texture2D(uNoise, gGrid * 0.05);
    vec4 n1 = texture2D(uNoise, gGrid * 0.41);
    vec4 n2 = texture2D(uNoise, gGrid * 2.7);
    float veg = smoothstep(-0.005, 0.03, c.g - max(c.r, c.b)) * (1.0 - road);
    float grass = (n2.b * 0.6 + n2.a * 0.4) * (0.6 + 0.8 * n1.g);
    float soil = n1.b * 0.5 + n2.g * 0.5;
    float asph = 0.75 + 0.25 * n2.a + 0.3 * (n0.r - 0.5);
    vec3 cv = c * mix(vec3(1.0), vec3(0.8, 1.15, 0.55), 0.35) * (0.35 + 1.4 * grass);
    vec3 cs = c * (0.6 + 0.8 * soil);
    vec3 cr = mix(c, vec3(0.15, 0.15, 0.155) * (0.6 + 1.0 * clamp(lum * 4.0, 0.0, 1.0)), 0.55) * asph;
    vec3 d = mix(mix(cs, cv, veg), cr, road);
    c = mix(c, d, nearK * 0.85 * (1.0 - gWater));
  }
  gRoad = road;
  vec3 deep = vec3(0.012, 0.045, 0.06);
  c = mix(c, mix(deep, min(c, vec3(0.1, 0.16, 0.18)), 0.25), gWater); // 沖合は写真が真っ白なことがある
  if (uNear.z > 0.0 && vViewDist < 320.0) {
    vec2 q = uNear.xy + vTuv * uNear.z;
    vec2 e = smoothstep(vec2(0.0), vec2(0.06), q) * smoothstep(vec2(0.0), vec2(0.06), 1.0 - q);
    vec4 rd = texture2D(uRoads, q);
    float a = rd.a * e.x * e.y * (1.0 - smoothstep(200.0, 320.0, vViewDist));
    float grain = 0.72 + 0.34 * texture2D(uNoise, gGrid * 3.1).a + 0.24 * texture2D(uNoise, gGrid * 0.19).g;
    c = mix(c, rd.rgb * grain, a);
    gWater *= 1.0 - a; // 川に架かる橋
  }
  diffuseColor.rgb = c;`)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
  float roughnessFactor = mix(0.95, mix(0.09, 0.28, smoothstep(500.0, 40000.0, vViewDist)), gWater);`)
      .replace('#include <emissivemap_fragment>', /* glsl */ `
  // 街灯。道路の上に、数十mおきのむらとして置く
  if (uNight > 0.0 && gRoad > 0.0) {
    float lamp = smoothstep(0.45, 0.8, texture2D(uNoise, gGrid * 0.021).g);
    totalEmissiveRadiance += uNight * gRoad * vec3(1.0, 0.58, 0.24) * (0.0016 + 0.009 * lamp);
  }`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `
  if (gWater > 0.01) {
    float amp = gWater * mix(0.16, 0.02, smoothstep(100.0, 6000.0, vViewDist));
    vec2 w = (texture2D(uNoise, gGrid * 0.11 + uTime * vec2(0.011, 0.017)).rg
            + texture2D(uNoise, gGrid * 0.37 - uTime * vec2(0.031, 0.013)).gr
            + texture2D(uNoise, gGrid * 0.029 + uTime * vec2(-0.003, 0.005)).rg - 1.5);
    normal = normalize(normal + (viewMatrix * vec4(w.x * amp, 0.0, w.y * amp, 0.0)).xyz);
  }`)
  }
  m.customProgramCacheKey = () => 'terrain'
  return m
}

/** 建物。壁は窓・階・汚れを計算で描き、屋上は航空写真を貼る */
export function buildingMaterial(roofMap: IUniform<Texture | null>): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ roughness: 0.8, metalness: 0, vertexColors: true })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uRoof: roofMap }, shared)
    s.vertexShader = s.vertexShader
      .replace('void main() {', /* glsl */ `
attribute vec2 aFacade; attribute vec4 aInfo;
varying vec2 vF; flat varying vec4 vInfo; varying float vViewDist;
void main() { vF = aFacade; vInfo = aInfo;`)
      .replace('#include <project_vertex>', '#include <project_vertex>\nvViewDist = length(mvPosition.xyz);')
    // aInfo: x=乱数 y=種類(0:屋上 1:住宅 2:集合住宅 3:オフィス 4:ガラス張り) z=高さ/2 w=未使用
    s.fragmentShader = s.fragmentShader
      .replace('void main() {', /* glsl */ `
uniform sampler2D uRoof, uNoise; uniform float uNight;
varying vec2 vF; flat varying vec4 vInfo; varying float vViewDist;
float gWin, gLit; float gGlass;
float hash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
float box(float x, float a, float b, float w) { return smoothstep(a - w, a + w, x) - smoothstep(b - w, b + w, x); }
void main() { gWin = 0.0; gLit = 0.0; gGlass = 0.0;`)
      .replace('#include <color_fragment>', /* glsl */ `
  float kind = floor(vInfo.y * 255.0 + 0.5);
  float seed = vInfo.x;
  if (kind < 0.5) {
    vec3 rc = texture2D(uRoof, vF).rgb;
    float rn = texture2D(uNoise, vF * 260.0).b;
    diffuseColor.rgb = rc * 0.58 * mix(1.0, 0.75 + 0.5 * rn, 1.0 - smoothstep(60.0, 500.0, vViewDist));
  } else {
    float bh = vInfo.z * 510.0;
    float floorH = kind < 1.5 ? 2.8 : kind < 2.5 ? 3.0 : 3.7;
    float winW = kind < 1.5 ? 3.2 + seed : kind < 2.5 ? 2.6 + seed * 1.6 : kind < 3.5 ? 1.6 + seed * 1.8 : 1.5;
    vec2 g = vec2(vF.x / winW, vF.y / floorH);
    vec2 id = floor(g), f = fract(g);
    vec2 fw = max(fwidth(g), 1e-4);
    float far = clamp(max(fw.x, fw.y) * 1.6 - 0.3, 0.0, 1.0); // 遠いと窓が潰れるので平均色へ寄せる
    vec2 lo, hi;
    if (kind < 1.5) { lo = vec2(0.28, 0.32); hi = vec2(0.72, 0.78); }
    else if (kind < 2.5) { lo = vec2(0.12, 0.22); hi = vec2(0.88, 0.82); }
    else if (kind < 3.5) { lo = vec2(seed > 0.5 ? 0.02 : 0.16, 0.28); hi = vec2(seed > 0.5 ? 0.98 : 0.84, 0.86); }
    else { lo = vec2(0.03, 0.02); hi = vec2(0.97, seed > 0.4 ? 0.97 : 0.8); }
    float win = box(f.x, lo.x, hi.x, fw.x * 0.7) * box(f.y, lo.y, hi.y, fw.y * 0.7);
    float cover = (hi.x - lo.x) * (hi.y - lo.y);
    if (kind < 1.5) win *= step(0.35, hash(vec3(id, seed * 91.0)));
    if (vF.y < 0.0 || vF.y > bh - 0.8) win = 0.0;
    gWin = mix(win, cover * (kind < 1.5 ? 0.65 : 1.0), far);
    vec4 dn = texture2D(uNoise, vec2(vF.x * 0.06, vF.y * 0.015) + seed);
    vec4 fnz = texture2D(uNoise, vF * 0.9);
    vec3 wall = diffuseColor.rgb * 0.82 * (0.78 + 0.35 * dn.g) * (0.92 + 0.16 * fnz.a);
    // 階の境目、窓枠の影、地面近くの汚れ
    float slab = 1.0 - smoothstep(0.0, fw.y * 1.5 + 0.04, f.y);
    wall *= 1.0 - 0.22 * slab * (1.0 - far);
    wall *= mix(0.62, 1.0, smoothstep(-0.5, 3.5, vF.y));
    float recess = box(f.y, hi.y - 0.10, hi.y, fw.y) + 0.6 * box(f.x, lo.x, lo.x + 0.05, fw.x);
    float room = hash(vec3(id, seed * 255.0));
    float curtain = step(0.62, room) * step(f.y, mix(0.3, 0.95, fract(room * 13.7)));
    vec3 glass = mix(vec3(0.035, 0.05, 0.06), vec3(0.09, 0.13, 0.15), seed);
    glass = mix(glass, vec3(0.32, 0.31, 0.28), curtain * 0.5 * (1.0 - far) * step(kind, 3.5));
    glass *= 1.0 - 0.5 * clamp(recess, 0.0, 1.0) * (1.0 - far);
    // 集合住宅のベランダの手すり
    if (kind > 1.5 && kind < 2.5 && seed > 0.35) {
      float rail = 1.0 - smoothstep(0.34, 0.34 + fw.y, f.y);
      wall = mix(wall, wall * 1.12, rail); gWin *= mix(1.0 - rail, 0.6, far);
    }
    // 街なかのビルの1階は店にする
    if (kind > 1.5 && vF.y > 0.0 && vF.y < 3.9 && bh > 8.0 && fract(seed * 23.7) > 0.3) {
      float sw = 5.0 + 4.0 * fract(seed * 5.1);
      float sx = vF.x / sw, sid = floor(sx), sf = fract(sx);
      float sh = hash(vec3(sid, seed * 317.0, 4.0));
      vec3 hue = 0.5 + 0.5 * cos(6.2832 * (sh * 3.7 + vec3(0.0, 0.33, 0.67)));
      float w = fwidth(sx) + 0.004;
      float sign_ = box(vF.y, 2.95, 3.65, 0.03) * box(sf, 0.05, 0.95, w);
      float shop = box(vF.y, 0.25, 2.8, 0.03) * box(sf, 0.06, 0.94, w) * (1.0 - box(fract(sf * 3.0), 0.0, 0.03, w * 3.0));
      vec3 board = mix(vec3(0.5), hue * hue, 0.55) * 0.42;
      wall = mix(wall * 0.8, board, sign_ * step(0.25, sh));
      glass = mix(vec3(0.06, 0.055, 0.05), vec3(0.2, 0.17, 0.13), smoothstep(0.3, 2.6, vF.y) * fnz.g);
      gWin = shop;
      room = 0.99 * sh;
    }
    diffuseColor.rgb = mix(wall, glass, gWin);
    gGlass = gWin * (kind > 3.5 ? 1.0 : 0.75);
    // 遠くでは窓1つずつではなく、数階ぶんのまとまりで明暗をつける
    float patch_ = smoothstep(0.42, 0.62, texture2D(uNoise, vec2(vF.x * 0.004, vF.y * 0.012) + seed * 7.0).b);
    float busy = 0.25 + 0.75 * fract(seed * 17.3);
    gLit = gWin * busy * mix(step(0.62, fract(room * 7.31)) * (0.4 + 0.9 * fract(room * 3.7)), patch_ * 0.4, far) * uNight;
  }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.85, 0.08, gGlass);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = 0.0;')
      .replace('#include <emissivemap_fragment>', /* glsl */ `
  totalEmissiveRadiance += gLit * mix(vec3(1.0, 0.62, 0.28), vec3(0.85, 0.92, 1.0), step(0.55, fract(seed * 5.3))) * 0.022;`)
      .replace('#include <lights_physical_fragment>', /* glsl */ `#include <lights_physical_fragment>
  // ガラスは正面からでも空を映す
  material.specularColor = mix(material.specularColor, vec3(0.16, 0.18, 0.2), gGlass);`)
  }
  m.customProgramCacheKey = () => 'building'
  return m
}

/** 木。葉の束の画像を貼った板を集めて作る。遠くの木は小さくして消す */
export function treeMaterial(map: Texture): MeshStandardMaterial {
  const m = new MeshStandardMaterial({
    map, alphaTest: 0.45, side: DoubleSide, roughness: 0.9, vertexColors: true, color: new Color(1, 1, 1),
  })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared)
    s.vertexShader = s.vertexShader
      .replace('void main() {', 'uniform float uTime, uTreeFar;\nvoid main() {')
      .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
  vec3 ip = (modelViewMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
  transformed *= 1.0 - smoothstep(uTreeFar * 0.8, uTreeFar, length(ip));
  transformed.xz += 0.03 * position.y * vec2(sin(uTime * 1.3 + instanceMatrix[3].x), cos(uTime * 1.1 + instanceMatrix[3].y)) * smoothstep(0.2, 1.0, position.y);`)
    // 板の裏表で明るさが変わらないように、法線の反転をやめる
    s.fragmentShader = s.fragmentShader.replace(
      '#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
  }
  m.customProgramCacheKey = () => 'tree'
  return m
}
