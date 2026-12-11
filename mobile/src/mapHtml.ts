import type { Area } from './types'

export const COLORS: Record<string, string> = {
  residential: '#fb7185', industrial: '#a78bfa', commercial: '#fbbf24', agricultural: '#84cc16',
  green: '#22c55e', institutional: '#38bdf8', water: '#2563eb', vacant: '#94a3b8',
  mixed: '#f97316', unclassified: '#64748b',
}

export function buildMapHtml(areas: Area[], center: [number, number] | null): string {
  const fc = {
    type: 'FeatureCollection',
    features: areas.map(a => ({
      type: 'Feature',
      geometry: a.geometry,
      properties: { id: a.id, category: a.category, name: a.name, area_code: a.area_code },
    })),
  }
  const match: any[] = ['match', ['get', 'category']]
  Object.entries(COLORS).forEach(([k, v]) => match.push(k, v))
  match.push('#64748b')
  const c = center ?? [78, 21]
  return `<!doctype html>
<html><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1"/>
<link href="https://unpkg.com/maplibre-gl@5.6.0/dist/maplibre-gl.css" rel="stylesheet"/>
<style>html,body,#map{height:100%;margin:0;background:#0b1420} .maplibregl-ctrl-attrib{font-size:9px}</style>
</head><body><div id="map"></div>
<script src="https://unpkg.com/maplibre-gl@5.6.0/dist/maplibre-gl.js"></script>
<script>
const areas = ${JSON.stringify(fc)};
const map = new maplibregl.Map({
  container: 'map',
  style: { version: 8, sources: { base: { type: 'raster', tileSize: 256,
    tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], attribution: '© OpenStreetMap' } },
    layers: [{ id: 'base', type: 'raster', source: 'base' }] },
  center: ${JSON.stringify(c)}, zoom: 12, dragRotate: false
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
map.on('load', () => {
  map.addSource('areas', { type: 'geojson', data: areas });
  map.addLayer({ id: 'fill', type: 'fill', source: 'areas', paint: { 'fill-color': ${JSON.stringify(match)}, 'fill-opacity': 0.45 } });
  map.addLayer({ id: 'line', type: 'line', source: 'areas', paint: { 'line-color': '#f8fafc', 'line-width': 1, 'line-opacity': 0.6 } });
  map.on('click', 'fill', (e) => {
    const f = e.features && e.features[0];
    if (f) window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'area', id: f.properties.id }));
  });
  const b = new maplibregl.LngLatBounds();
  areas.features.forEach(f => {
    const c = f.geometry.coordinates;
    const walk = (x) => Array.isArray(x[0]) ? x.forEach(walk) : b.extend(x);
    walk(c);
  });
  if (!b.isEmpty()) map.fitBounds(b, { padding: 30, maxZoom: 16, duration: 0 });
});
</script></body></html>`
}
