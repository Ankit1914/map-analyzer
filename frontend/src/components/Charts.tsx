import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip, BarChart, Bar, XAxis, YAxis, CartesianGrid, Legend, LineChart, Line } from 'recharts'
import type { Analytics } from '../lib/types'
import { fmtArea } from '../lib/categories'

const tooltipStyle = {
  background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, fontSize: 12, color: 'var(--text)',
}

export function LandUsePie({ analytics, height = 240 }: { analytics: Analytics; height?: number }) {
  const data = analytics.distribution.filter(d => d.value > 0)
  if (!data.length) return <div className="flex h-[240px] items-center justify-center text-xs muted">No classified area yet</div>
  return (
    <div className="flex items-center justify-center">
      <PieChart width={280} height={height}>
        <Pie data={data} dataKey="value" nameKey="label" cx="50%" cy="46%" innerRadius={52} outerRadius={84} paddingAngle={2} stroke="none">
          {data.map(item => <Cell key={item.category} fill={item.color} />)}
        </Pie>
        <Tooltip contentStyle={tooltipStyle} formatter={(value: any, name: any) => [fmtArea(Number(value)), name]} />
        <Legend wrapperStyle={{ fontSize: 10 }} />
      </PieChart>
    </div>
  )
}

export function CategoryBars({ analytics, height = 240 }: { analytics: Analytics; height?: number }) {
  const data = analytics.distribution.filter(d => d.value > 0).map(d => ({ name: d.label, ha: Number((d.value / 10000).toFixed(2)), color: d.color }))
  if (!data.length) return <div className="flex h-[240px] items-center justify-center text-xs muted">No data yet</div>
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
        <XAxis dataKey="name" tick={{ fontSize: 10, fill: 'var(--muted)' }} interval={0} angle={-18} textAnchor="end" height={52} />
        <YAxis tick={{ fontSize: 10, fill: 'var(--muted)' }} unit=" ha" />
        <Tooltip contentStyle={tooltipStyle} formatter={(v: any) => [`${v} ha`, 'Area']} />
        <Bar dataKey="ha" radius={[4, 4, 0, 0]}>
          {data.map((entry, i) => <Cell key={i} fill={entry.color} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}

export function BuildingDensityChart({ analytics, height = 220 }: { analytics: Analytics; height?: number }) {
  const data = [...analytics.sections].sort((a, b) => b.building_density_per_ha - a.building_density_per_ha).slice(0, 20)
    .map(s => ({ name: s.area_code.replace('A-', ''), density: Number(s.building_density_per_ha.toFixed(1)) }))
  if (!data.length) return <div className="flex h-[200px] items-center justify-center text-xs muted">No building data</div>
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
        <XAxis dataKey="name" tick={{ fontSize: 9, fill: 'var(--muted)' }} />
        <YAxis tick={{ fontSize: 10, fill: 'var(--muted)' }} />
        <Tooltip contentStyle={tooltipStyle} />
        <Bar dataKey="density" fill="#38bdf8" radius={[4, 4, 0, 0]} name="Buildings / ha" />
      </BarChart>
    </ResponsiveContainer>
  )
}

export function RoadCoverageChart({ analytics, height = 220 }: { analytics: Analytics; height?: number }) {
  const data = analytics.sections.slice(0, 24).map(s => ({ name: s.area_code.replace('A-', ''), road: Number((s.road_coverage_pct || 0).toFixed(1)) }))
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
        <XAxis dataKey="name" tick={{ fontSize: 9, fill: 'var(--muted)' }} />
        <YAxis tick={{ fontSize: 10, fill: 'var(--muted)' }} unit="%" />
        <Tooltip contentStyle={tooltipStyle} />
        <Line type="monotone" dataKey="road" stroke="#fbbf24" strokeWidth={2} dot={false} name="Road coverage %" />
      </LineChart>
    </ResponsiveContainer>
  )
}
