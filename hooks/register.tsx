import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Job } from '../types'
import { README, WRITER } from './writer'

// Long jobs (renders, bakes, trainings) write ~/.claude/progress/<id>.json as they go (~/.claude/progress/progress.mjs);
// this draws a bar for each above the prompt and says once, by a notification on the desktop and a push to the
// phone, when one finishes, fails, dies or stalls.

const jobs = atom({ plugin: 'render-progress', key: 'jobs' } as const, [] as Job[])

/** how often the folder is read; how long a finished job stays in the band; how old an end may be and still be told */
const EVERY = 5000
const LINGER = 20 * 60_000
const FRESH = 30 * 60_000

type Raw = {
  id: string
  title?: string
  unit?: string
  done?: number
  total?: number
  startDone?: number
  startedAt?: number
  updatedAt?: number
  status?: string
  note?: string
  pid?: number
  host?: string
  stallMs?: number
}

const span = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  const m = Math.round(s / 60)
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`
}
const pace = (ms: number) => (ms < 10_000 ? `${(ms / 1000).toFixed(1)} s` : span(ms))

/** the folder, and this machine's name (whose processes can be asked after): set as the session starts */
let dir = ''
let host = ''
/** each running job's recent writes (when, how far), for its pace now: a stall a while back shouldn't hold the estimate down */
const recent = new Map<string, [number, number][]>()
const WINDOW = 3 * 60_000


// what the folder says now, each job's state worked out
async function look($: EngineInterface, now: number) {
  const entries = await $.fs.list(dir).catch(() => [])
  const out: Job[] = []
  for (const f of entries) {
    if (f.kind !== 'file' || !f.name.endsWith('.json')) continue
    let r: Raw
    try {
      r = JSON.parse(await $.fs.read(`${dir}/${f.name}`))
    } catch {
      continue
    }
    const done = r.done ?? 0
    const total = r.total ?? 0
    const startedAt = r.startedAt ?? now
    const since = r.updatedAt ?? now
    const steps = done - (r.startDone ?? 0)
    const id = r.id ?? f.name.slice(0, -5)
    // the pace over the last few minutes, once there are three steps in them; till then, over the whole job
    const seen = (recent.get(id) ?? []).filter(([t, d]) => t > since - WINDOW && d <= done)
    if (!seen.length || seen[seen.length - 1]![1] !== done) seen.push([since, done])
    recent.set(id, seen)
    const [t0, d0] = seen[0]!
    const each = done - d0 >= 3 ? (since - t0) / (done - d0) : steps > 0 ? (since - startedAt) / steps : undefined
    let state: Job['state'] = r.status === 'done' ? 'done' : r.status === 'failed' ? 'failed' : 'running'
    if (state === 'running') {
      // gone without a word (killed, crashed): only a process of this machine can be asked after
      if (r.pid && (!r.host || r.host === host)) {
        const alive = await $.process.run(['kill', '-0', String(r.pid)]).then(x => x.exitCode === 0, () => true)
        if (!alive) state = 'died'
      }
      const stall = r.stallMs ?? Math.max(5 * 60_000, 10 * (each ?? 0))
      if (state === 'running' && now - since > stall) state = 'stalled'
    }
    const left = state === 'running' && each !== undefined ? Math.max(0, (total - done) * each - (now - since)) : undefined
    out.push({ id, title: r.title ?? r.id, unit: r.unit ?? 'steps', done, total, state, each, left, since, startedAt, note: r.note ?? '' })
  }
  return out.sort((a, b) => b.startedAt - a.startedAt)
}

// told once per job and end (a marker beside its file, so other sessions don't tell it again)
async function tell($: EngineInterface, j: Job, now: number) {
  if (j.state === 'running') return
  if (j.state !== 'stalled' && now - j.since > FRESH) return
  const mark = `${dir}/.told/${j.id}.${j.state}.${j.since}`
  if (await $.fs.exists(mark)) return
  await $.fs.write(mark, String(now))
  const took = span(j.since - j.startedAt)
  const text =
    j.state === 'done'
      ? `${j.title} finished: ${j.done}/${j.total} ${j.unit} in ${took}${j.note ? `, ${j.note}` : ''}`
      : j.state === 'failed'
        ? `${j.title} failed at ${j.done}/${j.total} ${j.unit}${j.note ? `: ${j.note}` : ''}`
        : j.state === 'died'
          ? `${j.title} died at ${j.done}/${j.total} ${j.unit}: its process is gone`
          : `${j.title} stalled at ${j.done}/${j.total} ${j.unit}: no step for ${span(now - j.since)}`
  await $.ui.notify(text, { title: 'Render progress' }).catch(() => undefined)
  await $.tool.call({ tool: 'PushNotification', message: text.slice(0, 190), status: 'proactive' }).catch(() => $.ui.toast(text))
}

async function poll($: EngineInterface) {
  const now = await $.clock.now()
  const all = await look($, now)
  for (const j of all) await tell($, j, now).catch(() => undefined)
  const shown = all.filter(j => j.state === 'running' || j.state === 'stalled' || now - j.since < LINGER)
  await update($, jobs, () => shown)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    dir = `${(await $.env.get('HOME')) ?? ''}/.claude/progress`
    host = (await $.process.run(['hostname']).then(x => x.stdout.trim(), () => '')) || ''
    // the writer jobs import, put there (or brought up to date) for them
    const writer = `${dir}/progress.mjs`
    const had = await $.fs.read(writer).catch(() => '')
    if (had.split('\n')[0] !== WRITER.split('\n')[0]) {
      await $.process.run(['mkdir', '-p', dir]).catch(() => undefined)
      await $.fs.write(writer, WRITER).catch(() => undefined)
      await $.fs.write(`${dir}/README.md`, README).catch(() => undefined)
    }
    await $.command.register({ name: 'progress', description: 'Long jobs in ~/.claude/progress: list them, or `clear` the finished ones' })
    await poll($).catch(() => undefined)
    $.clock.every(EVERY, () => void poll($).catch(() => undefined))
    return started
  })

  on('command.run', { command: 'progress' }, async ($, e) => {
    const now = await $.clock.now()
    const all = await look($, now)
    if (String(e.args ?? '').trim() === 'clear') {
      const gone = all.filter(j => j.state === 'done' || j.state === 'failed' || j.state === 'died')
      for (const j of gone) await $.process.run(['rm', '-f', `${dir}/${j.id}.json`])
      await poll($)
      return { text: gone.length ? `Cleared ${gone.length} finished job${gone.length > 1 ? 's' : ''}.` : 'Nothing finished to clear.' }
    }
    if (!all.length) return { text: `No jobs in ${dir}. Tools write them with ${dir}/progress.mjs (see its README).` }
    const rows = all.map(j => {
      const pct = j.total ? Math.round((100 * j.done) / j.total) : 0
      const extra = j.state === 'running' && j.left !== undefined ? `, ${span(j.left)} left` : j.note ? `, ${j.note}` : ''
      return `- **${j.title}**: ${j.state}, ${j.done}/${j.total} ${j.unit} (${pct}%)${extra}; started ${span(now - j.startedAt)} ago`
    })
    return { text: rows.join('\n') }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const list = await read($, jobs)
    if (!list.length) return next(e)
    const { Box, Progress, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        {list.slice(0, 4).map(j => {
          if (j.state === 'running' || j.state === 'stalled') {
            const bits = [`${j.done}/${j.total} ${j.unit}`]
            if (j.state === 'stalled') bits.unshift(`stalled ${span(Date.now() - j.since)}`)
            else if (j.each !== undefined) bits.push(`${pace(j.each)} each`, `${span(j.left ?? 0)} left`)
            return <Progress key={j.id} label={`${j.title} · ${bits.join(' · ')}`} value={j.total ? j.done / j.total : undefined} />
          }
          const word = j.state === 'done' ? `✓ ${j.title} finished in ${span(j.since - j.startedAt)}` : `✗ ${j.title} ${j.state} at ${j.done}/${j.total}`
          return (
            <Text key={j.id} dimColor={j.state === 'done'} color={j.state === 'done' ? undefined : 'error'}>
              {word}
              {j.note ? ` · ${j.note}` : ''}
            </Text>
          )
        })}
      </Box>
    )
  })
}
