export type Quality = 'low' | 'medium' | 'high'

export interface Preset { label: string; dpr: number; detail: number; radius: number; trees: number; shadow: number }

export const PRESETS: Record<Quality, Preset> = {
  low: { label: '軽い', dpr: 1, detail: 620, radius: 1, trees: 2500, shadow: 1024 },
  medium: { label: '標準', dpr: 1.25, detail: 430, radius: 2, trees: 6000, shadow: 2048 },
  high: { label: 'きれい', dpr: 2, detail: 300, radius: 3, trees: 12000, shadow: 4096 },
}

export function defaultQuality(): Quality {
  return matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency || 4) <= 4 ? 'low' : 'medium'
}
