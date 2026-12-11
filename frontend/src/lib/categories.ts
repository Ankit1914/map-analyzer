import type { Category } from './types'

export const CATEGORIES: Category[] = [
  'residential', 'industrial', 'commercial', 'agricultural', 'green',
  'institutional', 'water', 'vacant', 'mixed', 'unclassified',
]

export const COLORS: Record<Category, string> = {
  residential: '#fb7185',
  industrial: '#a78bfa',
  commercial: '#fbbf24',
  agricultural: '#84cc16',
  green: '#22c55e',
  institutional: '#38bdf8',
  water: '#2563eb',
  vacant: '#94a3b8',
  mixed: '#f97316',
  road: '#e2e8f0',
  building: '#cbd5e1',
  unclassified: '#64748b',
}

export const LABELS: Record<Category, string> = {
  residential: 'Residential',
  industrial: 'Industrial',
  commercial: 'Commercial',
  agricultural: 'Agricultural',
  green: 'Green space',
  institutional: 'Institutional',
  water: 'Water body',
  vacant: 'Vacant land',
  mixed: 'Mixed use',
  road: 'Road',
  building: 'Building',
  unclassified: 'Unclassified',
}

export function categoryColor(c: string) {
  return COLORS[c as Category] ?? COLORS.unclassified
}

export function categoryLabel(c: string) {
  return LABELS[c as Category] ?? c
}

export function fmtNum(n: number | null | undefined, digits = 0) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—'
  return n.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: 0 })
}

export function fmtArea(sqm: number | null | undefined) {
  if (!sqm && sqm !== 0) return '—'
  if (sqm >= 1_000_000) return `${(sqm / 1_000_000).toFixed(2)} km²`
  if (sqm >= 10_000) return `${(sqm / 10_000).toFixed(2)} ha`
  return `${Math.round(sqm).toLocaleString()} m²`
}

export function fmtBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function timeAgo(iso: string) {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000
  if (diff < 60) return 'just now'
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`
  return new Date(iso).toLocaleDateString()
}
