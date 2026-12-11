import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import type { Project } from '../lib/types'
import { Loader2 } from 'lucide-react'

export function ProjectGuard({ children, requireProject = true }: { children: (project: Project) => React.ReactNode; requireProject?: boolean }) {
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api.projects()
      .then(list => setProjects(list.filter(p => !p.archived)))
      .catch(err => setError(err.message))
  }, [])

  if (error) return <div className="panel p-6 text-sm text-rose-400">{error}</div>
  if (!projects) return <div className="flex items-center gap-2 p-6 text-sm muted"><Loader2 size={16} className="animate-spin" /> Loading projects…</div>
  if (requireProject && projects.length === 0) {
    return (
      <div className="panel mx-auto mt-10 max-w-lg p-8 text-center">
        <h2 className="text-lg font-semibold">No projects yet</h2>
        <p className="muted mt-2 text-sm">Create a project from My Projects, then upload a map file to begin.</p>
        <a className="btn btn-primary mt-5 inline-flex" href="/projects">Go to projects</a>
      </div>
    )
  }
  return <>{children(projects[0])}</>
}

export function useProject(projectId: number | null) {
  const [project, setProject] = useState<Project | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!projectId) return
    api.project(projectId).then(setProject).catch(e => setError(e.message))
  }, [projectId])
  return { project, setProject, error }
}
