// 使っている公開データの一覧。すべて登録不要で、ブラウザから直接読める。
// 追加するときは、利用条件と出典表記を必ず確認して attribution に書く。
type BBox = [west: number, south: number, east: number, north: number]

export interface ImagerySource {
  id: string
  minZoom: number
  maxZoom: number
  bounds: BBox[]
  attribution: string
  link: string
  /** 明るさ・彩度の補正（写真ごとの色の差をならす） */
  gain: number
  saturation: number
  url(z: number, x: number, y: number): string
}

const wmts = (base: string, layer: string, style: string, set: string) =>
  (z: number, x: number, y: number) =>
    `${base}?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${layer}&STYLE=${style}` +
    `&FORMAT=image/jpeg&TILEMATRIXSET=${set}&TILEMATRIX=${z}&TILEROW=${y}&TILECOL=${x}`

export const BASE_IMAGERY: ImagerySource = {
  id: 's2', minZoom: 0, maxZoom: 14, bounds: [[-180, -90, 180, 90]], gain: 1, saturation: 0.9,
  attribution: 'Sentinel-2 cloudless by EOX (Contains modified Copernicus Sentinel data 2016 & 2017)',
  link: 'https://s2maps.eu',
  url: (z, x, y) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/${z}/${y}/${x}.jpg`,
}

export const REGIONAL_IMAGERY: ImagerySource[] = [
  {
    id: 'gsi', minZoom: 14, maxZoom: 18, gain: 1, saturation: 1,
    bounds: [[128, 30, 146, 45.6], [122.8, 24, 131.5, 30], [139, 24, 143, 34]],
    attribution: '国土地理院 シームレス空中写真', link: 'https://maps.gsi.go.jp/development/ichiran.html',
    url: (z, x, y) => `https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/${z}/${x}/${y}.jpg`,
  },
  {
    id: 'swiss', minZoom: 13, maxZoom: 19, gain: 1, saturation: 1,
    bounds: [[5.95, 45.81, 10.5, 47.81]],
    attribution: '© swisstopo', link: 'https://www.swisstopo.admin.ch',
    url: (z, x, y) =>
      `https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/${z}/${x}/${y}.jpeg`,
  },
  {
    id: 'ign', minZoom: 13, maxZoom: 19, gain: 1, saturation: 1,
    bounds: [[-5.2, 42.3, 8.25, 51.1], [8.5, 41.3, 9.6, 43.1], [55.2, -21.4, 55.9, -20.8]],
    attribution: 'IGN-F / Géoplateforme', link: 'https://geoservices.ign.fr',
    url: wmts('https://data.geopf.fr/wmts', 'ORTHOIMAGERY.ORTHOPHOTOS', 'normal', 'PM'),
  },
  {
    id: 'pdok', minZoom: 13, maxZoom: 19, gain: 1, saturation: 1,
    bounds: [[3.3, 50.75, 7.25, 53.6]],
    attribution: 'PDOK / Beeldmateriaal Nederland (CC BY 4.0)', link: 'https://www.pdok.nl',
    url: (z, x, y) =>
      `https://service.pdok.nl/hwh/luchtfotorgb/wmts/v1_0/Actueel_orthoHR/EPSG:3857/${z}/${x}/${y}.jpeg`,
  },
  {
    id: 'basemap-at', minZoom: 13, maxZoom: 19, gain: 1, saturation: 1,
    bounds: [[9.5, 46.35, 17.2, 49.05]],
    attribution: 'basemap.at (CC BY 4.0)', link: 'https://basemap.at',
    url: (z, x, y) =>
      `https://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/${z}/${y}/${x}.jpeg`,
  },
  {
    id: 'pnoa', minZoom: 13, maxZoom: 19, gain: 1, saturation: 1,
    bounds: [[-9.4, 35.9, 4.4, 43.9], [-18.3, 27.5, -13.3, 29.5]],
    attribution: 'PNOA © Instituto Geográfico Nacional de España (CC BY 4.0)', link: 'https://www.ign.es',
    url: wmts('https://www.ign.es/wmts/pnoa-ma', 'OI.OrthoimageCoverage', 'default', 'GoogleMapsCompatible'),
  },
  {
    id: 'usgs', minZoom: 13, maxZoom: 16, gain: 1, saturation: 1,
    bounds: [[-125, 24.4, -66.8, 49.5], [-170, 54, -130, 71.5], [-160.6, 18.8, -154.7, 22.4], [-67.4, 17.8, -65.2, 18.6]],
    attribution: 'USGS The National Map', link: 'https://basemap.nationalmap.gov',
    url: (z, x, y) =>
      `https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/${z}/${y}/${x}`,
  },
]

export const inBounds = (bounds: BBox[], lon: number, lat: number): boolean =>
  bounds.some(([w, s, e, n]) => lon >= w && lon <= e && lat >= s && lat <= n)

/** タイル中心で使う写真の候補を、細かい順に返す。最後は必ず全世界の写真になる */
export function imageryCandidates(z: number, lon: number, lat: number): ImagerySource[] {
  const list = REGIONAL_IMAGERY.filter((s) => z >= s.minZoom && inBounds(s.bounds, lon, lat))
  return [...list, BASE_IMAGERY]
}

// ---- 標高 ----
export const TERRARIUM_MAX = 15
export const terrariumUrl = (z: number, x: number, y: number) =>
  `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`
export const GSI_DEM_MIN = 9
export const GSI_DEM_MAX = 14
export const gsiDemUrl = (z: number, x: number, y: number) =>
  `https://cyberjapandata.gsi.go.jp/xyz/dem_png/${z}/${x}/${y}.png`
export const GSI_BOUNDS = REGIONAL_IMAGERY[0].bounds

/** 海面より低い陸地。ここ以外の負の標高は海底なので 0 に切り上げる */
const BELOW_SEA: BBox[] = [
  [35.2, 30.4, 35.8, 33.2], // 死海・ヨルダン渓谷
  [-117.4, 35.6, -116.3, 37.1], // デスバレー
  [-116.3, 32.5, -115.2, 33.8], // ソルトン湖
  [46, 36, 55.5, 49], // カスピ海沿岸
  [88, 42, 91, 43.5], // トルファン
  [40, 13, 41.5, 15], // ダナキル
  [26, 28.5, 29.5, 30.6], // カッターラ低地
  [4.2, 51.6, 6.2, 53.1], // オランダ
  [136.5, -30, 138, -27.8], // エーア湖
]
export const allowsBelowSea = (lon: number, lat: number) => inBounds(BELOW_SEA, lon, lat)

export const VECTOR_TILEJSON = 'https://tiles.openfreemap.org/planet'

export const DATA_CREDITS = [
  { text: '© OpenStreetMap contributors', link: 'https://www.openstreetmap.org/copyright' },
  { text: 'OpenFreeMap © OpenMapTiles', link: 'https://openfreemap.org' },
  { text: '標高: Mapzen Terrain Tiles（SRTM・USGS・GMTED ほか）', link: 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md' },
  { text: '標高（日本）: 国土地理院 標高タイル', link: 'https://maps.gsi.go.jp/development/ichiran.html' },
]
