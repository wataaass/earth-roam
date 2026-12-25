export type Quality = 'low' | 'medium' | 'high'

export interface Preset { label: string; dpr: number; detail: number; radius: number; shadow: number
  trees: number // 木の密度
  treeFar: number // 木を描く距離（m）
  road: [number, number] // 路面の絵の [画素, 範囲m]
}

export const PRESETS: Record<Quality, Preset> = {
  low: { label: '軽い', dpr: 1, detail: 620, radius: 1, trees: 0.55, treeFar: 950, shadow: 1024, road: [1024, 380] },
  medium: { label: '標準', dpr: 1.25, detail: 430, radius: 2, trees: 0.9, treeFar: 1100, shadow: 2048, road: [2048, 600] },
  high: { label: 'きれい', dpr: 2, detail: 300, radius: 3, trees: 1, treeFar: 1900, shadow: 4096, road: [4096, 900] },
}

export function defaultQuality(): Quality {
  return matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency || 4) <= 4 ? 'low' : 'medium'
}
