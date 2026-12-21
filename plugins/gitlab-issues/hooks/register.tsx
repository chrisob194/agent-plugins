import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren } from 'claude-code'

import type { Issue, Label, Snapshot } from '../types'

const PANE = 'gitlab-issues'
const AMBER = '#f0b35a'
const NEW_ROW = '#1c1a14'
const GREY = '#888888'
const TRIAGE = ['needs-triage', 'ready-for-agent', 'ready-for-human']
const STALE_MS = 60_000

const EMPTY: Snapshot = {
  project: '',
  issues: null,
  labels: [],
  newIids: [],
  at: 0,
  trigger: '',
  error: null,
}
const snapshot = atom({ plugin: 'gitlab-issues', key: 'snapshot' } as const, EMPTY, {
  shape: 'snapshot-1',
})
const filter = atom({ plugin: 'gitlab-issues', key: 'filter' } as const, null)
const nextCheckAt = atom({ plugin: 'gitlab-issues', key: 'nextCheckAt' } as const, 0)
const detected = atom({ plugin: 'gitlab-issues', key: 'detected' } as const, [])

// A failure whose message is what the pane and the summary row show.
class Problem extends Error {}

const explain = (stderr: string): string => {
  if (/not a git repository|none of the git remotes|no git remote/i.test(stderr))
    return 'No GitLab remote in this folder.'
  if (/\b401\b|unauthori[sz]ed|not authenticated|not logged in|auth login/i.test(stderr))
    return 'glab is not logged in: run glab auth login.'
  const said = stderr
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '' && line !== 'ERROR')
    .join(' ')
  return `GitLab API error: ${said.slice(0, 160) || 'glab failed.'}`
}

const glab = async ($: EngineInterface, endpoint: string): Promise<unknown> => {
  let ran
  try {
    ran = await $.process.run(['glab', 'api', endpoint], { timeoutMs: 60_000 })
  } catch (err) {
    // run rejects when glab cannot start, or is still running at the timeout
    throw new Problem(
      /time/i.test(String(err))
        ? 'GitLab API error: glab did not answer in time.'
        : 'glab is not installed (or not on PATH).',
    )
  }
  if (ran.exitCode !== 0) throw new Problem(explain(ran.stderr || ran.stdout))
  try {
    return JSON.parse(ran.stdout)
  } catch {
    throw new Problem('GitLab API error: glab did not answer JSON.')
  }
}

type ApiIssue = { iid: number; title: string; labels: string[]; updated_at: string }

const fetchOnce = async ($: EngineInterface, trigger: string) => {
  const at = await $.clock.now()
  try {
    // shortcut: only the first 100 open issues and labels, add paging when a project outgrows it
    const [project, apiIssues, apiLabels] = await Promise.all([
      glab($, 'projects/:id'),
      glab($, 'projects/:id/issues?state=opened&per_page=100'),
      glab($, 'projects/:id/labels?per_page=100'),
    ])
    const issues: Issue[] = (apiIssues as ApiIssue[]).map(one => ({
      iid: one.iid,
      title: one.title,
      labels: one.labels,
      updatedAt: one.updated_at,
    }))
    const labels: Label[] = (apiLabels as Label[]).map(({ name, color }) => ({ name, color }))
    await update($, snapshot, prev => {
      const known = prev.issues && new Set(prev.issues.map(one => one.iid))
      return {
        project: (project as { name: string }).name,
        issues,
        labels,
        newIids: known ? issues.filter(one => !known.has(one.iid)).map(one => one.iid) : [],
        at,
        trigger,
        error: null,
      }
    })
  } catch (err) {
    const error = err instanceof Problem ? err.message : `GitLab API error: ${String(err)}`
    // The last good list stays as the baseline for "new", but the pane shows the error.
    await update($, snapshot, prev => ({ ...prev, at, trigger, error }))
  }
}

// WCAG relative luminance of a #rrggbb color.
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

// Black or white, whichever contrasts more with the background.
const ink = (hex: string) => {
  const l = luminance(hex)
  return (l + 0.05) / 0.05 >= 1.05 / (l + 0.05) ? '#000000' : '#ffffff'
}

// The color mixed halfway with white: the value part of a scoped label.
const lighter = (hex: string) =>
  '#' +
  [1, 3, 5]
    .map(i => Math.round((parseInt(hex.slice(i, i + 2), 16) + 255) / 2).toString(16).padStart(2, '0'))
    .join('')

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`

const ago = (ms: number) => {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return 'today'
  const days = Math.floor(hours / 24)
  if (days < 7) return plural(days, 'day')
  if (days < 30) return plural(Math.floor(days / 7), 'week')
  if (days < 365) return plural(Math.floor(days / 30), 'month')
  return plural(Math.floor(days / 365), 'year')
}

const colorOf = (labels: Label[], name: string) => {
  const color = labels.find(one => one.name === name)?.color ?? ''
  return /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : GREY
}

// At most one refresh runs; triggers that arrive meanwhile queue one more.
let isRunning = false
let queued: string | undefined

const refresh = async ($: EngineInterface, trigger: string) => {
  if (isRunning) {
    queued = trigger
    return
  }
  isRunning = true
  try {
    await fetchOnce($, trigger)
    while (queued !== undefined) {
      const again = queued
      queued = undefined
      await fetchOnce($, again)
    }
  } finally {
    isRunning = false
  }
}

export const register: Register = (on, options) => {
  const everyMs = Math.max(1, Number(options.refreshMinutes) || 10) * 60_000

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'issues',
      description: 'Open or close the pane of open GitLab issues',
    })
    const planNext = async () => {
      const now = await $.clock.now()
      await update($, nextCheckAt, () => now + everyMs)
    }
    await planNext()
    $.clock.every(everyMs, () => {
      void planNext()
      void refresh($, 'timed check')
    })
    void refresh($, 'at session start')

    return next(e)
  })

  on('command.run', { command: 'issues' }, async $ => {
    if ((await $.ui.panes()).some(pane => pane.id === PANE)) {
      await $.ui.close({ id: PANE })
      return { text: 'Issues pane closed.' }
    }
    await $.ui.open({ id: PANE, title: 'Issues', columns: 72 })
    return { text: 'Issues pane opened.' }
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const ran = await next(e)
    const hit = /\bglab\s+(issue(?:\s+[a-z]+)?|api)\b/.exec(e.command)
    const isIssueCall = hit && (hit[1] !== 'api' || /\bissues\b/.test(e.command))
    if (isIssueCall && ran.deny === undefined) {
      await update($, detected, ids => [...ids, e.tool_use_id].slice(-50))
      void refresh($, `after glab ${hit[1]}`)
    }

    return ran
  })

  on('prompt.submit', ($, e, next) => {
    // Checked in the background: the prompt never waits on it.
    void (async () => {
      const { at } = await read($, snapshot)
      if (!isRunning && (await $.clock.now()) - at > STALE_MS) await refresh($, 'on prompt')
    })()

    return next(e)
  })

  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const row = await next(e)
    if (e.props.tool !== 'Bash' || !(await read($, detected)).includes(e.props.tool_use_id)) return row
    const { Box, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        {row}
        <Text color={AMBER} dimColor>
          ⎿ issues: pane refreshed (glab command detected)
        </Text>
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const snap = await read($, snapshot)
    const title = <Text bold>issues</Text>

    if (snap.error !== null)
      return (
        <Box gap={3}>
          {title}
          <Text color="error">{snap.error}</Text>
        </Box>
      )
    if (snap.issues === null)
      return (
        <Box gap={3}>
          {title}
          <Text dimColor>loading…</Text>
        </Box>
      )
    const issues = snap.issues
    const triage = TRIAGE.flatMap(name => {
      const label = snap.labels.find(one => one.name === name)
      const count = issues.filter(one => one.labels.includes(name)).length
      return label || count > 0 ? [{ name, count, color: colorOf(snap.labels, name) }] : []
    })

    return (
      <Box gap={3}>
        {title}
        <Text dimColor>{issues.length} open</Text>
        {triage.map(one => (
          <Box gap={1}>
            <Text color={one.color}>■</Text>
            <Text dimColor>
              {one.count} {one.name}
            </Text>
          </Box>
        ))}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const snap = await read($, snapshot)
    const selected = await read($, filter)
    const nextAt = await read($, nextCheckAt)
    const now = await $.clock.now()
    const columns = Math.max(10, e.props.bodyColumns)
    const rule = <Text dimColor>{'─'.repeat(columns - 1)}</Text>

    const chip = (name: string) => {
      const color = colorOf(snap.labels, name)
      const cut = name.lastIndexOf('::')
      if (cut < 0)
        return (
          <Box flexShrink={0}>
            <Text backgroundColor={color} color={ink(color)} bold size="footnote">
              {` ${name} `}
            </Text>
          </Box>
        )
      const soft = lighter(color)
      return (
        <Box flexShrink={0}>
          <Text backgroundColor={color} color={ink(color)} bold size="footnote">
            {` ${name.slice(0, cut)} `}
          </Text>
          <Text backgroundColor={soft} color={ink(soft)} bold size="footnote">
            {` ${name.slice(cut + 2)} `}
          </Text>
        </Box>
      )
    }

    const header = (
      <Box flexWrap="wrap" justifyContent="space-between" columnGap={2}>
        <Text bold>{snap.project ? `Issues · ${snap.project}` : 'Issues'}</Text>
        <Text dimColor>
          {snap.at === 0 ? 'loading…' : `refreshed ${ago(now - snap.at)} · ${snap.trigger}`}
        </Text>
      </Box>
    )
    const footer = (
      <Box flexWrap="wrap" justifyContent="space-between" columnGap={2}>
        <Text dimColor>/issues opens and closes the pane</Text>
        <Text dimColor>next check in {Math.max(0, Math.ceil((nextAt - now) / 60_000))} min</Text>
      </Box>
    )
    const frame = (body: RenderChildren) => (
      <Box flexDirection="column">
        {header}
        {rule}
        {body}
        {rule}
        {footer}
      </Box>
    )

    if (snap.error !== null) return frame(<Text color="error">{snap.error}</Text>)
    if (snap.issues === null) return frame(<Text dimColor>Loading open issues…</Text>)

    const issues = snap.issues
    const counts = new Map<string, number>()
    for (const one of issues)
      for (const name of one.labels) counts.set(name, (counts.get(name) ?? 0) + 1)
    if (selected !== null && !counts.has(selected)) counts.set(selected, 0)
    const filters = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    const shown = selected === null ? issues : issues.filter(one => one.labels.includes(selected))
    const numberWidth = Math.max(...issues.map(one => String(one.iid).length + 1), 2)

    const filterBar = (
      <Box flexWrap="wrap" columnGap={1}>
        <Button key="filter-all" plain onPress={() => update($, filter, () => null)}>
          <Text inverse={selected === null}>{`[all ${issues.length}]`}</Text>
        </Button>
        {filters.map(([name, count]) => (
          <Button key={`label:${name}`} plain onPress={() => update($, filter, () => name)}>
            <Text inverse={selected === name}>{`[${name} ${count}]`}</Text>
          </Button>
        ))}
      </Box>
    )

    const row = (one: Issue) => {
      const isNew = snap.newIids.includes(one.iid)
      return (
        <Box flexDirection="column" backgroundColor={isNew ? NEW_ROW : undefined}>
          <Box gap={2}>
            <Box width={numberWidth + 1} justifyContent="flex-end">
              <Text dimColor>{`#${one.iid}`}</Text>
            </Box>
            <Box flexGrow={1} flexShrink={1}>
              <Text wrap="wrap">{one.title}</Text>
            </Box>
            {isNew && (
              <Text color={AMBER} dimColor>
                new
              </Text>
            )}
          </Box>
          <Box paddingLeft={numberWidth + 3} flexWrap="wrap" justifyContent="space-between" columnGap={2}>
            <Box flexWrap="wrap" columnGap={1} flexShrink={1}>
              {one.labels.map(chip)}
            </Box>
            <Box flexShrink={0}>
              <Text dimColor>{ago(now - Date.parse(one.updatedAt))}</Text>
            </Box>
          </Box>
          {rule}
        </Box>
      )
    }

    return frame(
      <Box flexDirection="column">
        {filterBar}
        {rule}
        {/* other surfaces scroll the whole tree, and Desktop's older engine refuses the prop */}
        <Box flexDirection="column" overflowY={e.surface === 'terminal' ? 'scroll' : undefined}>
          {shown.length === 0 ? (
            <Text dimColor>
              {selected === null ? 'No open issues.' : 'No open issues with this label.'}
            </Text>
          ) : (
            shown.map(row)
          )}
        </Box>
      </Box>,
    )
  })
}
