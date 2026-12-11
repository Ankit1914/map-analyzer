import { useEffect, useState, useCallback } from 'react'
import {
  ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, SafeAreaView, ScrollView,
  StyleSheet, Text, TextInput, View, Platform,
} from 'react-native'
import { StatusBar } from 'expo-status-bar'
import * as DocumentPicker from 'expo-document-picker'
import { WebView } from 'react-native-webview'
import { api, setToken, getToken, API_URL } from './src/api'
import { buildMapHtml } from './src/mapHtml'
import type { Area, Project, Run } from './src/types'

const C = {
  bg: '#070d16', panel: '#0e1724', panel2: '#131f30', line: '#1e2c40',
  text: '#e6edf7', muted: '#8ba0b8', accent: '#38bdf8', danger: '#f87171', ok: '#34d399',
}

type Screen = 'login' | 'projects' | 'project'

export default function App() {
  const [ready, setReady] = useState(false)
  const [screen, setScreen] = useState<Screen>('login')
  const [user, setUser] = useState<any>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [project, setProject] = useState<Project | null>(null)
  const [areas, setAreas] = useState<Area[]>([])
  const [analytics, setAnalytics] = useState<any>(null)
  const [selected, setSelected] = useState<Area | null>(null)
  const [run, setRun] = useState<Run | null>(null)
  const [tab, setTab] = useState<'map' | 'areas' | 'stats'>('map')
  const [refreshing, setRefreshing] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    (async () => {
      try {
        const token = await getToken()
        if (token) {
          const me = await api.me()
          setUser(me)
          setScreen('projects')
          setProjects(await api.projects())
        }
      } catch { await setToken(null) }
      setReady(true)
    })()
  }, [])

  const loadProjects = useCallback(async () => {
    setRefreshing(true)
    try { setProjects(await api.projects()) } catch (e: any) { setMessage(e.message) }
    setRefreshing(false)
  }, [])

  const openProject = async (p: Project) => {
    setProject(p); setScreen('project'); setTab('map'); setSelected(null)
    setMessage('Loading map data…')
    try {
      const [a, stats] = await Promise.all([api.areas(p.id), api.analytics(p.id)])
      setAreas(a.areas); setAnalytics(stats); setMessage('')
    } catch (e: any) { setMessage(e.message) }
  }

  const refreshProject = async () => {
    if (!project) return
    setRefreshing(true)
    try {
      const [a, stats] = await Promise.all([api.areas(project.id), api.analytics(project.id)])
      setAreas(a.areas); setAnalytics(stats)
    } catch (e: any) { setMessage(e.message) }
    setRefreshing(false)
  }

  const runAnalysis = async () => {
    if (!project) return
    try {
      const created = await api.analyze(project.id, { fetch_osm: true, road_buffer_m: 12, min_area_sqm: 400, grid_size: 4 })
      setRun(created)
      const timer = setInterval(async () => {
        try {
          const current = await api.run(created.id)
          setRun(current)
          if (['done', 'error', 'cancelled'].includes(current.status)) {
            clearInterval(timer)
            if (current.status === 'done') {
              await refreshProject()
              setMessage(`Analysis complete: ${current.message}`)
            } else if (current.error) setMessage(current.error)
          }
        } catch { clearInterval(timer) }
      }, 2000)
    } catch (e: any) { setMessage(e.message) }
  }

  const upload = async () => {
    if (!project) return
    try {
      const picked = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true })
      if (picked.canceled) return
      setMessage(`Uploading ${picked.assets.length} file(s)…`)
      for (const asset of picked.assets) {
        await api.upload(project.id, { uri: asset.uri, name: asset.name, mimeType: asset.mimeType })
      }
      setMessage('Upload finished. Run the analysis to update sections.')
    } catch (e: any) { setMessage(e.message) }
  }

  const updateCategory = async (area: Area, category: string) => {
    try {
      const updated = await api.updateArea(area.id, { category })
      setAreas(prev => prev.map(a => (a.id === updated.id ? updated : a)))
      setSelected(updated)
      setMessage(`Category set to ${category}`)
    } catch (e: any) { setMessage(e.message) }
  }

  if (!ready) {
    return <SafeAreaView style={[s.root, s.center]}><ActivityIndicator color={C.accent} /><Text style={s.muted}>Connecting…</Text></SafeAreaView>
  }

  if (screen === 'login') {
    return <LoginScreen onDone={async (token, me) => {
      await setToken(token); setUser(me); setScreen('projects'); setProjects(await api.projects())
    }} />
  }

  if (screen === 'projects') {
    return (
      <SafeAreaView style={s.root}>
        <StatusBar style="light" />
        <View style={s.header}>
          <View>
            <Text style={s.title}>Map Analyzer</Text>
            <Text style={s.muted}>{user?.name} · {projects.length} projects</Text>
          </View>
          <Pressable onPress={async () => { await setToken(null); setScreen('login'); setUser(null) }} style={s.logout}>
            <Text style={{ color: C.muted, fontSize: 12 }}>Log out</Text>
          </Pressable>
        </View>
        {message ? <Text style={s.message}>{message}</Text> : null}
        <FlatList
          data={projects}
          keyExtractor={item => String(item.id)}
          contentContainerStyle={{ padding: 16, gap: 10 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={loadProjects} tintColor={C.accent} />}
          renderItem={({ item }) => (
            <Pressable style={s.card} onPress={() => openProject(item)}>
              <Text style={s.cardTitle}>{item.name}</Text>
              <Text style={s.muted} numberOfLines={2}>{item.description || 'No description'}</Text>
              <View style={s.row}>
                <Text style={s.stat}>{item.area_count ?? 0} sections</Text>
                <Text style={s.stat}>{((item.total_area_sqm ?? 0) / 10000).toFixed(1)} ha</Text>
                <Text style={s.stat}>{item.layer_count ?? 0} layers</Text>
              </View>
            </Pressable>
          )}
          ListEmptyComponent={<Text style={[s.muted, { padding: 24, textAlign: 'center' }]}>No projects. Create one on the web app, or check the API URL.</Text>}
          ListFooterComponent={<Text style={[s.muted, { fontSize: 10, paddingVertical: 12, textAlign: 'center' }]}>API: {API_URL}</Text>}
        />
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={s.root}>
      <StatusBar style="light" />
      <View style={s.header}>
        <Pressable onPress={() => { setScreen('projects'); setRun(null); setMessage('') }}>
          <Text style={{ color: C.accent, fontSize: 13 }}>← Projects</Text>
        </Pressable>
        <Text style={s.title} numberOfLines={1}>{project?.name}</Text>
        <Pressable onPress={upload}><Text style={{ color: C.accent, fontSize: 13 }}>Upload</Text></Pressable>
      </View>

      <View style={s.tabs}>
        {(['map', 'areas', 'stats'] as const).map(t => (
          <Pressable key={t} onPress={() => setTab(t)} style={[s.tab, tab === t && s.tabActive]}>
            <Text style={{ color: tab === t ? C.accent : C.muted, fontSize: 13, textTransform: 'capitalize' }}>{t}</Text>
          </Pressable>
        ))}
        <Pressable onPress={runAnalysis} style={[s.tab, { marginLeft: 'auto' }]}>
          <Text style={{ color: '#04121f', fontSize: 12, fontWeight: '700', backgroundColor: C.accent, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 }}>Analyze</Text>
        </Pressable>
      </View>

      {run && !['done', 'cancelled'].includes(run.status) && (
        <View style={{ paddingHorizontal: 16, paddingVertical: 6 }}>
          <Text style={s.muted}>{run.progress}% · {run.stage || 'Queued'}</Text>
          <View style={s.progressTrack}><View style={[s.progressFill, { width: `${run.progress}%` }]} /></View>
        </View>
      )}
      {message ? <Text style={s.message}>{message}</Text> : null}

      {tab === 'map' && (
        <View style={{ flex: 1 }}>
          {areas.length ? (
            <WebView
              originWhitelist={['*']}
              source={{ html: buildMapHtml(areas, project?.center as any) }}
              style={{ flex: 1, backgroundColor: C.bg }}
              onMessage={(ev) => {
                try {
                  const data = JSON.parse(ev.nativeEvent.data)
                  if (data.type === 'area') setSelected(areas.find(a => a.id === data.id) ?? null)
                } catch { /* ignore */ }
              }}
            />
          ) : (
            <View style={[s.center, { flex: 1, padding: 24 }]}>
              <Text style={s.muted}>No sections yet. Upload data and tap Analyze.</Text>
            </View>
          )}
          {selected && (
            <View style={s.sheet}>
              <View style={s.row}>
                <Text style={s.cardTitle}>{selected.name || selected.area_code}</Text>
                <Pressable onPress={() => setSelected(null)}><Text style={{ color: C.muted }}>✕</Text></Pressable>
              </View>
              <Text style={s.muted}>{selected.area_code} · {selected.category} · {(selected.area_sqm / 10000).toFixed(2)} ha · {Math.round(selected.confidence * 100)}% confidence</Text>
              <Text style={[s.muted, { fontSize: 11, marginTop: 4 }]}>
                Buildings {selected.stats.building_count ?? 0} · Road cover {selected.stats.road_coverage_pct ?? 0}%
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }}>
                {['residential', 'commercial', 'industrial', 'green', 'agricultural', 'vacant', 'unclassified'].map(cat => (
                  <Pressable key={cat} onPress={() => updateCategory(selected, cat)}
                    style={[s.chip, selected.category === cat && { borderColor: C.accent }]}>
                    <Text style={{ fontSize: 11, color: C.text }}>{cat}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          )}
        </View>
      )}

      {tab === 'areas' && (
        <FlatList
          data={areas}
          keyExtractor={item => String(item.id)}
          contentContainerStyle={{ padding: 16, gap: 8 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refreshProject} tintColor={C.accent} />}
          renderItem={({ item }) => (
            <Pressable style={s.card} onPress={() => { setSelected(item); setTab('map') }}>
              <View style={s.row}>
                <Text style={s.cardTitle}>{item.name || item.area_code}</Text>
                <Text style={[s.stat, { color: C.accent }]}>{item.category}</Text>
              </View>
              <Text style={s.muted}>{item.area_code} · {(item.area_sqm / 10000).toFixed(2)} ha · {item.stats.building_count ?? 0} buildings</Text>
            </Pressable>
          )}
          ListEmptyComponent={<Text style={[s.muted, { textAlign: 'center', padding: 24 }]}>No sections</Text>}
        />
      )}

      {tab === 'stats' && (
        <ScrollView contentContainerStyle={{ padding: 16, gap: 8 }} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refreshProject} tintColor={C.accent} />}>
          {analytics ? (
            <>
              {[
                ['Total area', `${analytics.totals.area_hectares} ha`],
                ['Sections', String(analytics.totals.sections)],
                ['Buildings', String(analytics.totals.buildings)],
                ['Road length', `${analytics.totals.road_length_m} m`],
                ['Intersections', String(analytics.totals.intersections)],
              ].map(([label, value]) => (
                <View key={label} style={[s.card, s.row]}>
                  <Text style={s.muted}>{label}</Text>
                  <Text style={{ color: C.text, fontWeight: '600' }}>{value}</Text>
                </View>
              ))}
              <Text style={[s.cardTitle, { marginTop: 8 }]}>Land use</Text>
              {analytics.distribution.map((d: any) => (
                <View key={d.category} style={[s.card, s.row]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: d.color }} />
                    <Text style={{ color: C.text }}>{d.label}</Text>
                  </View>
                  <Text style={s.muted}>{d.percentage}%</Text>
                </View>
              ))}
              {analytics.recommendations?.suggestions?.slice(0, 3).map((sug: any, i: number) => (
                <View key={i} style={s.card}>
                  <Text style={[s.cardTitle, { fontSize: 13 }]}>{sug.title}</Text>
                  <Text style={s.muted}>{sug.detail}</Text>
                </View>
              ))}
              <Text style={[s.muted, { fontSize: 10, marginTop: 4 }]}>{analytics.recommendations?.disclaimer}</Text>
            </>
          ) : <Text style={s.muted}>No statistics yet. Run an analysis.</Text>}
        </ScrollView>
      )}
    </SafeAreaView>
  )
}

function LoginScreen({ onDone }: { onDone: (token: string, me: any) => Promise<void> }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async () => {
    setBusy(true); setError('')
    try {
      const res = await api.login(email.trim(), password)
      await onDone(res.token, res.user)
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <SafeAreaView style={[s.root, { justifyContent: 'center', padding: 24 }]}>
      <StatusBar style="light" />
      <Text style={[s.title, { fontSize: 26, marginBottom: 6 }]}>Map Analyzer</Text>
      <Text style={[s.muted, { marginBottom: 24 }]}>AI geo-spatial analysis on your phone. Use the same account as the web app.</Text>
      <Text style={s.label}>Email</Text>
      <TextInput style={s.input} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" placeholder="you@example.com" placeholderTextColor={C.muted} />
      <Text style={s.label}>Password</Text>
      <TextInput style={s.input} value={password} onChangeText={setPassword} secureTextEntry placeholder="••••••••" placeholderTextColor={C.muted} />
      {error ? <Text style={{ color: C.danger, fontSize: 12, marginTop: 8 }}>{error}</Text> : null}
      <Pressable onPress={submit} disabled={busy} style={s.button}>
        {busy ? <ActivityIndicator color="#04121f" /> : <Text style={{ color: '#04121f', fontWeight: '700' }}>Sign in</Text>}
      </Pressable>
      <Text style={[s.muted, { fontSize: 10, marginTop: 20 }]}>Server: {API_URL}{Platform.OS === 'android' ? ' (10.0.2.2 = host machine)' : ''}</Text>
    </SafeAreaView>
  )
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.line, gap: 8 },
  title: { color: C.text, fontSize: 17, fontWeight: '600', flexShrink: 1 },
  logout: { padding: 6 },
  muted: { color: C.muted, fontSize: 12, marginTop: 2 },
  message: { color: '#fbbf24', fontSize: 11, paddingHorizontal: 16, paddingVertical: 6 },
  card: { backgroundColor: C.panel, borderWidth: 1, borderColor: C.line, borderRadius: 14, padding: 12, gap: 3 },
  cardTitle: { color: C.text, fontSize: 14, fontWeight: '600', flexShrink: 1 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  stat: { color: C.muted, fontSize: 11 },
  tabs: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: C.line, paddingHorizontal: 8 },
  tab: { paddingHorizontal: 12, paddingVertical: 10 },
  tabActive: { borderBottomWidth: 2, borderBottomColor: C.accent },
  progressTrack: { height: 5, backgroundColor: C.line, borderRadius: 4, overflow: 'hidden', marginTop: 4 },
  progressFill: { height: '100%', backgroundColor: C.accent },
  sheet: { position: 'absolute', left: 10, right: 10, bottom: 12, backgroundColor: C.panel, borderWidth: 1, borderColor: C.line, borderRadius: 14, padding: 12, gap: 4 },
  chip: { borderWidth: 1, borderColor: C.line, backgroundColor: C.panel2, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, marginRight: 6 },
  label: { color: C.muted, fontSize: 11, textTransform: 'uppercase', marginTop: 12, marginBottom: 4 },
  input: { backgroundColor: C.panel, borderWidth: 1, borderColor: C.line, borderRadius: 10, color: C.text, paddingHorizontal: 12, paddingVertical: 10 },
  button: { backgroundColor: C.accent, borderRadius: 10, alignItems: 'center', paddingVertical: 12, marginTop: 16 },
})
