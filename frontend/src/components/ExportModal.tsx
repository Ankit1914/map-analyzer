import { useState } from 'react'
import { Download } from 'lucide-react'
import { Modal } from './ui'
import { api } from '../lib/api'
import type { Area, Layer } from '../lib/types'

const FORMATS = [
  { id: 'geojson', label: 'GeoJSON', note: 'Polygons + attributes, WGS84' },
  { id: 'shp', label: 'Shapefile (.zip)', note: 'ESRI shapefile with .prj' },
  { id: 'kml', label: 'KML', note: 'Google Earth, styled by category' },
  { id: 'gpkg', label: 'GeoPackage (.zip)', note: 'OGC GeoPackage, EPSG:4326' },
  { id: 'csv', label: 'CSV', note: 'Attribute table' },
  { id: 'xlsx', label: 'Excel (.xlsx)', note: 'Areas + summary sheet' },
  { id: 'pdf', label: 'PDF report', note: 'Summary, distribution, sections' },
]

export function ExportModal({ projectId, areas, layers, selectedAreaId, onClose }: {
  projectId: number
  areas: Area[]
  layers: Layer[]
  selectedAreaId: number | null
  onClose: () => void
}) {
  const [format, setFormat] = useState('geojson')
  const [scope, setScope] = useState<'all' | 'selected'>('all')
  const [includeLayers, setIncludeLayers] = useState(true)
  const [title, setTitle] = useState('Map Analyzer report')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const run = async () => {
    setBusy(true); setError('')
    try {
      await api.exportProject(projectId, {
        format,
        area_ids: scope === 'selected' && selectedAreaId ? [selectedAreaId] : null,
        include_layers: includeLayers && (format === 'geojson'),
        title,
      })
      onClose()
    } catch (err: any) {
      setError(err.message || 'Export failed')
    } finally { setBusy(false) }
  }

  return (
    <Modal title="Export analysis" onClose={onClose} width="max-w-xl">
      <div className="space-y-4">
        <div>
          <div className="label mb-2">Format</div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {FORMATS.map(f => (
              <button key={f.id} onClick={() => setFormat(f.id)}
                className={`panel-2 p-2.5 text-left text-xs ${format === f.id ? 'ring-1 ring-cyan-400' : ''}`}>
                <div className="font-medium">{f.label}</div>
                <div className="muted mt-0.5 text-[10px]">{f.note}</div>
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="label mb-2">Sections</div>
          <div className="flex gap-2">
            <button className={`btn flex-1 text-xs ${scope === 'all' ? 'btn-active' : ''}`} onClick={() => setScope('all')}>
              All ({areas.length})
            </button>
            <button className={`btn flex-1 text-xs ${scope === 'selected' ? 'btn-active' : ''}`} onClick={() => setScope('selected')} disabled={!selectedAreaId}>
              Selected section
            </button>
          </div>
        </div>
        {format === 'geojson' && (
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={includeLayers} onChange={e => setIncludeLayers(e.target.checked)} />
            Include uploaded layers ({layers.length})
          </label>
        )}
        {format === 'pdf' && (
          <label className="block text-xs muted">
            Report title
            <input className="input mt-1" value={title} onChange={e => setTitle(e.target.value)} />
          </label>
        )}
        {error && <div className="text-xs text-rose-400">{error}</div>}
        <button className="btn btn-primary w-full" onClick={run} disabled={busy || (scope === 'selected' && !selectedAreaId)}>
          <Download size={14} /> {busy ? 'Preparing export…' : 'Export'}
        </button>
        <p className="text-[11px] muted">Coordinates are written in EPSG:4326 (WGS84). Shapefile and GeoPackage include a CRS definition.</p>
      </div>
    </Modal>
  )
}
