/** A job as the band draws it: read from ~/.claude/progress/<id>.json, its state worked out */
export type Job = {
  id: string
  title: string
  unit: string
  done: number
  total: number
  /** running, stalled (no step for a while), done, failed, died (its process is gone) */
  state: 'running' | 'stalled' | 'done' | 'failed' | 'died'
  /** ms per step, and ms left, when known */
  each?: number
  left?: number
  /** since when it is in this state: its last write */
  since: number
  startedAt: number
  note: string
}

declare module 'claude-code' {
  interface PluginState {
    'render-progress': { jobs: Job[] }
  }
}
