import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren } from 'claude-code'

import type { Issue, Label, Snapshot } from '../types'

const PANE = 'gitlab-issues'
const AMBER = '#f0b35a'
const NEW_ROW = '#1c1a14'
const GREY = '#888888'
const TRIAGE = ['needs-triage', 'ready-for-agent', 'ready-for-human']
const STALE_MS = 60_000
const RULE_WIDTH = 400 // wider than any pane
// The next skill for an issue, from the first of its labels found here.
const ACTIONS = [
  { label: 'needs-triage', button: 'Triage', command: 'mattpocock-skills:triage' },
  { label: 'ready-for-agent', button: 'Implement', command: 'mattpocock-skills:implement' },
  { label: 'wayfinder:map', button: 'Wayfind', command: 'mattpocock-skills:wayfinder' },
]
type Action = (typeof ACTIONS)[number]
const slash = (action: Action, iid: number) => `/${action.command.split(':')[1]} #${iid}`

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
const confirming = atom({ plugin: 'gitlab-issues', key: 'confirming' } as const, null)

const runAction = async ($: EngineInterface, action: Action, iid: number) => {
  await update($, confirming, () => null)
  const shown = slash(action, iid)
  // $.command.run would queue until idle (a turn, or a prompt waiting mid-turn): refuse instead.
  if ((await $.session.info()).state?.status !== 'idle') {
    await $.ui.toast(`Claude is working: run ${shown} again when the turn ends.`)
    return
  }
  try {
    await $.command.run({ command: 'clear' })
    await $.command.run({ command: action.command, args: `#${iid}` })
  } catch (err) {
    await $.ui.toast(`${shown} failed: ${err instanceof Error ? err.message : String(err)}`)
  }
}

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

// A row's compact age: 5m, 3h, 2d, 3mo, 1y.
const age = (ms: number) => {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d`
  return days < 365 ? `${Math.floor(days / 30)}mo` : `${Math.floor(days / 365)}y`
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
    const confirmingIid = await read($, confirming)
    const commands = new Set((await $.command.list()).map(one => one.name))
    const isTerminal = e.surface === 'terminal'
    // A rule that never wraps: a line wider than any pane, clipped by its one-row box.
    const rule = (
      <Box height={1} overflow="hidden">
        <Box width={RULE_WIDTH} flexShrink={0}>
          <Text dimColor wrap="clip">
            {'─'.repeat(RULE_WIDTH)}
          </Text>
        </Box>
      </Box>
    )

    // The one chip, for rows and filters; a scoped label a::b gets two tones.
    // Text only, so it fits in a Button (Desktop refuses a Box there).
    // framed: on Desktop a row chip sits in a colored Box that already paints the first tone.
    const chipText = (name: string, count?: number, framed = false) => {
      const color = colorOf(snap.labels, name)
      const suffix = count === undefined ? '' : ` ${count}`
      const cut = name.lastIndexOf('::')
      const parts: [string, string][] =
        cut < 0 ? [[name + suffix, color]] : [[name.slice(0, cut), color], [name.slice(cut + 2) + suffix, lighter(color)]]
      return (
        <Text>
          {isTerminal && <Text color={color}>▐</Text>}
          {parts.map(([text, bg], i) => (
            <Text backgroundColor={framed && i === 0 ? undefined : bg} color={ink(bg)} bold size="footnote">
              {framed ? text : ` ${text} `}
            </Text>
          ))}
          {isTerminal && <Text color={parts[parts.length - 1]![1]}>▌</Text>}
        </Text>
      )
    }
    const chip = (name: string) => {
      const color = colorOf(snap.labels, name)
      return isTerminal ? (
        <Box flexShrink={0}>{chipText(name)}</Box>
      ) : (
        <Box flexShrink={0} paddingX="xs" paddingY={0} borderStyle="round" borderColor={color} backgroundColor={color}>
          {chipText(name, undefined, true)}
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

    const filterBar = (
      <Box flexWrap="wrap" columnGap={1}>
        <Button key="filter-all" plain onPress={() => update($, filter, () => null)}>
          {selected === null ? (
            <Text inverse bold>{` all ${issues.length} `}</Text>
          ) : (
            <Text dimColor>{`all ${issues.length}`}</Text>
          )}
        </Button>
        {filters.map(([name, count]) => (
          <Button key={`label:${name}`} plain onPress={() => update($, filter, () => name)}>
            {selected === name ? (
              chipText(name, count)
            ) : (
              <Text>
                <Text color={colorOf(snap.labels, name)}>● </Text>
                <Text dimColor>{`${name} ${count}`}</Text>
              </Text>
            )}
          </Button>
        ))}
      </Box>
    )

    const card = (one: Issue) => {
      const isNew = snap.newIids.includes(one.iid)
      const first = one.labels.map(name => ACTIONS.find(a => a.label === name)).find(a => a !== undefined)
      const action = first && commands.has(first.command) ? first : undefined
      return (
        <Box
          flexDirection="column"
          borderStyle="round"
          borderColor={GREY}
          borderDimColor
          paddingX={1}
          backgroundColor={isNew ? NEW_ROW : undefined}
        >
          <Box gap={1}>
            <Text color={AMBER} bold>{`#${one.iid}`}</Text>
            <Box flexGrow={1} flexShrink={1}>
              <Text bold wrap="wrap">{one.title}</Text>
            </Box>
            {isNew && (
              <Text color={AMBER} dimColor>
                new
              </Text>
            )}
            {action && confirmingIid !== one.iid && (
              <Button key={`action:${one.iid}`} variant="primary" onPress={() => update($, confirming, () => one.iid)}>
                <Text>{`▶ ${action.button}`}</Text>
              </Button>
            )}
          </Box>
          {action && confirmingIid === one.iid && (
            <Box flexWrap="wrap" columnGap={1}>
              <Text wrap="wrap">{`Clear this session and run ${slash(action, one.iid)}?`}</Text>
              <Button key={`run:${one.iid}`} variant="primary" onPress={() => runAction($, action, one.iid)}>
                <Text>Clear and run</Text>
              </Button>
              <Button key={`cancel:${one.iid}`} onPress={() => update($, confirming, () => null)}>
                <Text>Cancel</Text>
              </Button>
            </Box>
          )}
          <Box flexWrap="wrap" justifyContent="space-between" columnGap={2}>
            <Box flexWrap="wrap" columnGap={1} flexShrink={1}>
              {one.labels.map(chip)}
            </Box>
            <Box flexShrink={0}>
              <Text dimColor>{age(now - Date.parse(one.updatedAt))}</Text>
            </Box>
          </Box>
        </Box>
      )
    }

    return frame(
      <Box flexDirection="column">
        {filterBar}
        {/* other surfaces scroll the whole tree, and Desktop's older engine refuses the prop */}
        <Box flexDirection="column" overflowY={e.surface === 'terminal' ? 'scroll' : undefined}>
          {shown.length === 0 ? (
            <Text dimColor>
              {selected === null ? 'No open issues.' : 'No open issues with this label.'}
            </Text>
          ) : (
            shown.map(card)
          )}
        </Box>
      </Box>,
    )
  })
}
