import { useEffect, useState } from 'react'
import { Pencil, Split, Merge, Trash2, Save, X, MapPin } from 'lucide-react'
import type { Area, Category } from '../lib/types'
import { CATEGORIES, categoryColor, categoryLabel, fmtArea, fmtNum } from '../lib/categories'

interface Props {
  area: Area | null
  readOnly?: boolean
  editingVertices: boolean
  onToggleEdit: () => void
  onSave: (data: { name?: string; category?: Category; notes?: string }) => Promise<void>
  onDelete: () => void
  onSplit: () => void
  onMerge: () => void
  onClose: () => void
}

const GRID_STATS: { key: string; label: string; suffix?: string; fmt?: (v: number) => string }[] = [
  { key: 'residential_pct', label: 'Residential', suffix: '%' },
  { key: 'industrial_pct', label: 'Industrial', suffix: '%' },
  { key: 'commercial_pct', label: 'Commercial', suffix: '%' },
  { key: 'agricultural_pct', label: 'Agricultural', suffix: '%' },
  { key: 'green_pct', label: 'Green space', suffix: '%' },
  { key: 'institutional_pct', label: 'Institutional', suffix: '%' },
  { key: 'water_pct', label: 'Water', suffix: '%' },
  { key: 'vacant_pct', label: 'Vacant', suffix: '%' },
  { key: 'road_coverage_pct', label: 'Road cover', suffix: '%' },
  { key: 'building_count', label: 'Buildings' },
  { key: 'building_density_per_ha', label: 'Buildings / ha' },
  { key: 'road_length_m', label: 'Road length', fmt: (v) => `${fmtNum(v)} m` },
]

export function AreaPanel({ area, readOnly, editingVertices, onToggleEdit, onSave, onDelete, onSplit, onMerge, onClose }: Props) {
  const [name, setName] = useState('')
  const [category, setCategory] = useState<Category>('unclassified')
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    if (!area) return
    setName(area.name)
    setCategory(area.category)
    setNotes(area.notes || '')
    setDirty(false)
  }, [area?.id])

  if (!area) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
        <MapPin size={22} className="muted" />
        <div className="text-sm font-medium">No section selected</div>
        <p className="text-xs muted">Click a polygon on the map to see its land use, area, buildings and confidence.</p>
      </div>
    )
  }

  const save = async () => {
    setSaving(true)
    try {
      await onSave({ name, category, notes })
      setDirty(false)
    } finally { setSaving(false) }
  }

  const stat = (key: string) => Number(area.stats[key] ?? 0)

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start gap-2 border-b p-3" style={{ borderColor: 'var(--line)' }}>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: categoryColor(area.category) }} />
            <span className="font-mono text-[11px] muted">{area.area_code}</span>
            <span className="badge text-[10px]" style={{ color: categoryColor(area.category), borderColor: categoryColor(area.category) + '55' }}>
              {categoryLabel(area.category)}
            </span>
          </div>
          <div className="mt-1 truncate text-sm font-semibold">{area.name}</div>
        </div>
        <button className="btn btn-ghost px-1.5 py-1" onClick={onClose} title="Close"><X size={15} /></button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        <div className="grid grid-cols-2 gap-2">
          {[
            ['Area (m²)', fmtNum(area.area_sqm)],
            ['Hectares', `${(area.area_sqm / 10000).toFixed(2)} ha`],
            ['Acres', `${(area.area_sqm / 4046.8564224).toFixed(2)} ac`],
            ['Confidence', `${Math.round((area.confidence || 0) * 100)}%`],
            ['Buildings', fmtNum(stat('building_count'))],
            ['Density', `${fmtNum(stat('building_density_per_ha'), 1)}/ha`],
          ].map(([label, value]) => (
            <div key={label as string} className="panel-2 px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider muted">{label}</div>
              <div className="text-sm font-semibold">{value}</div>
            </div>
          ))}
        </div>

        <div>
          <div className="card-title mb-2">Land use breakdown</div>
          <div className="space-y-1.5">
            {GRID_STATS.map(s => {
              const v = stat(s.key)
              return (
                <div key={s.key} className="flex items-center justify-between text-xs">
                  <span className="muted">{s.label}</span>
                  <span className="font-medium">{s.fmt ? s.fmt(v) : `${fmtNum(v, 1)}${s.suffix ?? ''}`}</span>
                </div>
              )
            })}
            <div className="flex items-center justify-between text-xs">
              <span className="muted">Population</span>
              <span className="font-medium">{area.stats.population != null ? fmtNum(area.stats.population) : 'Not available'}</span>
            </div>
          </div>
        </div>

        <div className="space-y-2 border-t pt-3" style={{ borderColor: 'var(--line)' }}>
          <div className="card-title">Edit section</div>
          <label className="block text-xs muted">
            Name
            <input className="input mt-1" value={name} disabled={readOnly}
              onChange={e => { setName(e.target.value); setDirty(true) }} />
          </label>
          <label className="block text-xs muted">
            Category
            <select className="select mt-1" value={category} disabled={readOnly}
              onChange={e => { setCategory(e.target.value as Category); setDirty(true) }}>
              {CATEGORIES.map(c => <option key={c} value={c}>{categoryLabel(c)}</option>)}
            </select>
          </label>
          <label className="block text-xs muted">
            Notes
            <textarea className="textarea mt-1 min-h-[60px]" value={notes} disabled={readOnly}
              onChange={e => { setNotes(e.target.value); setDirty(true) }} />
          </label>
          <button className="btn btn-primary w-full text-xs" disabled={readOnly || saving || !dirty} onClick={save}>
            <Save size={13} /> {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>

        <div className="space-y-1.5">
          <button className={`btn w-full text-xs ${editingVertices ? 'btn-active' : ''}`} disabled={readOnly} onClick={onToggleEdit}>
            <Pencil size={13} /> {editingVertices ? 'Stop editing vertices' : 'Edit boundary vertices'}
          </button>
          <div className="grid grid-cols-2 gap-1.5">
            <button className="btn text-xs" disabled={readOnly} onClick={onSplit}><Split size={13} /> Split</button>
            <button className="btn text-xs" disabled={readOnly} onClick={onMerge}><Merge size={13} /> Merge</button>
          </div>
          <button className="btn btn-danger w-full text-xs" disabled={readOnly} onClick={onDelete}><Trash2 size={13} /> Delete section</button>
        </div>

        <div className="space-y-1 border-t pt-3 text-[11px] muted" style={{ borderColor: 'var(--line)' }}>
          <div>Centroid: {area.centroid_lat?.toFixed(5)}, {area.centroid_lon?.toFixed(5)}</div>
          <div>Method: {area.method || area.source} · Source: {area.source}</div>
          <div>Classification confidence: {Math.round((area.confidence || 0) * 100)}%</div>
          <div className="pt-1">AI-assisted values are estimates. Verify boundaries and land use before decisions.</div>
        </div>
      </div>
    </div>
  )
}
