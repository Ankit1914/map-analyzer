import { useCallback, useRef, useState } from 'react'
import { UploadCloud, FileUp, X } from 'lucide-react'
import { getToken } from '../lib/api'
import { fmtBytes } from '../lib/categories'

interface UploadResult {
  upload: { id: number; original_name: string; status: string; layer_count?: number; error?: string; warnings?: string[] }
  layers: { id: number; name: string; kind: string; feature_count: number }[]
}

export function UploadZone({ projectId, onUploaded, allowGeoref = true }: { projectId: number; onUploaded: () => void; allowGeoref?: boolean }) {
  const [dragging, setDragging] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [progress, setProgress] = useState(0)
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<UploadResult[]>([])
  const [error, setError] = useState('')
  const [bbox, setBbox] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)

  const addFiles = (list: FileList | null) => {
    if (!list) return
    setFiles(prev => [...prev, ...Array.from(list)])
    setError('')
  }

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files)
  }, [])

  const submit = () => {
    if (!files.length) return
    setBusy(true); setProgress(0); setError(''); setResults([])
    const form = new FormData()
    files.forEach(f => form.append('files', f))
    if (bbox.trim()) form.append('georef_bbox', bbox.trim())
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `/api/projects/${projectId}/uploads`)
    const token = getToken()
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) setProgress(Math.round((e.loaded / e.total) * 90)) }
    xhr.onload = () => {
      setBusy(false)
      setProgress(100)
      try {
        const data = JSON.parse(xhr.responseText)
        if (xhr.status >= 400) throw new Error(data.detail || 'Upload failed')
        setResults(data.results || [])
        setFiles([])
        onUploaded()
      } catch (err: any) {
        setError(err.message || 'Upload failed')
      }
    }
    xhr.onerror = () => { setBusy(false); setError('Network error during upload') }
    xhr.send(form)
  }

  return (
    <div className="space-y-3">
      <div
        onDragOver={e => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
        className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-8 text-center transition ${dragging ? 'border-cyan-400 bg-cyan-400/5' : ''}`}
        style={{ borderColor: dragging ? undefined : 'var(--line)' }}
      >
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-cyan-500/10 text-cyan-400"><UploadCloud size={20} /></div>
        <div className="text-sm font-medium">Drag and drop map files here</div>
        <div className="text-xs muted">or click to browse · SHP (+DBF, SHX, PRJ in one ZIP), GeoJSON, KML/KMZ, GeoPackage, GeoTIFF, CSV, DXF, PDF, PNG, JPG</div>
        <div className="text-[11px] muted">Large files are uploaded in chunks with progress. Max 512 MB per file.</div>
        <input ref={inputRef} type="file" multiple className="hidden" onChange={e => addFiles(e.target.files)} />
      </div>

      {allowGeoref && (
        <details className="panel-2 px-3 py-2 text-xs">
          <summary className="cursor-pointer font-medium">Optional georeference for images / PDF maps</summary>
          <p className="muted mt-1">Enter the bounding box in decimal degrees: west, south, east, north. You can also georeference later from the Layers panel.</p>
          <input className="input mt-2" placeholder="77.55, 12.93, 77.62, 12.99" value={bbox} onChange={e => setBbox(e.target.value)} />
        </details>
      )}

      {files.length > 0 && (
        <div className="panel-2 p-3">
          <div className="mb-2 flex items-center justify-between">
            <div className="text-xs font-medium">{files.length} file(s) selected · {fmtBytes(files.reduce((s, f) => s + f.size, 0))}</div>
            <button className="btn btn-ghost px-2 py-1 text-xs" onClick={() => setFiles([])} disabled={busy}>Clear</button>
          </div>
          <div className="max-h-32 space-y-1 overflow-y-auto">
            {files.map((f, i) => (
              <div key={`${f.name}-${i}`} className="flex items-center gap-2 text-xs">
                <FileUp size={12} className="muted" />
                <span className="truncate">{f.name}</span>
                <span className="ml-auto muted">{fmtBytes(f.size)}</span>
                <button className="btn btn-ghost px-1 py-0.5" onClick={() => setFiles(prev => prev.filter((_, idx) => idx !== i))}><X size={11} /></button>
              </div>
            ))}
          </div>
          {busy && (
            <div className="mt-3">
              <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ background: 'var(--line)' }}>
                <div className="h-full rounded-full bg-cyan-400 transition-all" style={{ width: `${progress}%` }} />
              </div>
              <div className="mt-1 text-[11px] muted">{progress}% — parsing may take longer for large layers</div>
            </div>
          )}
          <button className="btn btn-primary mt-3 w-full" onClick={submit} disabled={busy}>
            {busy ? 'Uploading…' : 'Upload and parse'}
          </button>
        </div>
      )}

      {error && <div className="panel-2 border-rose-500/30 px-3 py-2 text-xs text-rose-300">{error}</div>}

      {results.map(r => (
        <div key={r.upload.id} className="panel-2 p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="truncate font-medium">{r.upload.original_name}</span>
            <span className={`badge ${r.upload.status === 'error' ? 'text-rose-400' : r.upload.status === 'needs_georef' ? 'text-amber-400' : 'text-emerald-400'}`}>{r.upload.status}</span>
          </div>
          {r.upload.error && <div className="mt-1 text-rose-300">{r.upload.error}</div>}
          {(r.upload.warnings || []).map((w, i) => <div key={i} className="mt-1 text-amber-300/80">⚠ {w}</div>)}
          {r.layers.length > 0 && (
            <div className="mt-2 space-y-1">
              {r.layers.map(l => (
                <div key={l.id} className="flex justify-between muted">
                  <span className="truncate">{l.name}</span>
                  <span>{l.kind === 'raster' ? 'raster' : `${l.feature_count} features`}</span>
                </div>
              ))}
            </div>
          )}
          {r.upload.status === 'needs_georef' && <div className="mt-1 text-amber-300/90">Set a bounding box in the Layers panel before analysis.</div>}
        </div>
      ))}
    </div>
  )
}
