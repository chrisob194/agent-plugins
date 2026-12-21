// PROTOTYPE, throwaway (issue #5): three variants of the gitlab-issues pane,
// switchable with ‹ › in the pane header. Real data via glab when the folder has
// a GitLab remote, fixture data otherwise. No tests, no polish: pick a variant.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren } from 'claude-code'

import type { Data, Issue, Label } from '../types'

const PANE = 'gitlab-issues-proto'
// bumped on every edit: shows in the header whether the surface has reloaded
const REV = 7
const AMBER = '#f0b35a'
const GREY = '#888888'
const TRIAGE = ['needs-triage', 'ready-for-agent', 'ready-for-human']
const VARIANTS = [
  ['A', 'Schede'],
  ['B', 'Lista densa'],
  ['C', 'Per triage'],
] as const

const data = atom({ plugin: 'gitlab-issues-proto', key: 'data' } as const, null)
const variant = atom({ plugin: 'gitlab-issues-proto', key: 'variant' } as const, 'A')
const filter = atom({ plugin: 'gitlab-issues-proto', key: 'filter' } as const, null)
const caps = atom({ plugin: 'gitlab-issues-proto', key: 'caps' } as const, 0)
// Terminal chip ends: [left, right, name]. Nerd Font glyphs need a patched font.
const CAPS = [
  ['◖', '◗', 'semicerchi'],
  ['\ue0b6', '\ue0b4', 'nerd font'],
  ['▐', '▌', 'mezzi blocchi'],
] as const

const DAY = 86_400_000
const FIXTURE_LABELS: Label[] = [
  { name: 'bug', color: '#dc143c' },
  { name: 'enhancement', color: '#f0f0a0' },
  { name: 'docs', color: '#8e44ad' },
  { name: 'needs-triage', color: '#e17d0f' },
  { name: 'ready-for-agent', color: '#428bca' },
  { name: 'ready-for-human', color: '#5cb85c' },
  { name: 'weight::2', color: '#6699cc' },
  { name: 'priority::high', color: '#cc0033' },
  { name: 'area::ui', color: '#009966' },
]
const fixtureIssues = (now: number): Issue[] =>
  (
    [
      [40, 'Crash when the config file is empty', ['bug', 'ready-for-agent', 'weight::2', 'priority::high'], 0.02],
      [39, 'Pane rule wraps on a second line when the dock is narrow and the title is very long indeed', ['bug', 'area::ui', 'needs-triage'], 0.5],
      [37, 'Rename the settings command to config', ['enhancement', 'ready-for-human'], 3],
      [35, 'Document the install script on Windows', ['docs', 'needs-triage'], 8],
      [31, 'Show assignee avatars', ['enhancement', 'area::ui', 'weight::2'], 40],
      [28, 'Paging past 100 issues', ['enhancement', 'ready-for-agent'], 120],
    ] as const
  ).map(([iid, title, labels, days]) => ({
    iid,
    title,
    labels: [...labels],
    updatedAt: new Date(now - days * DAY).toISOString(),
  }))

const glab = async ($: EngineInterface, endpoint: string) => {
  const ran = await $.process.run(['glab', 'api', endpoint], { timeoutMs: 60_000 })
  if (ran.exitCode !== 0) throw new Error(ran.stderr.trim().split('\n')[0] || 'glab failed')
  return JSON.parse(ran.stdout) as unknown
}

const load = async ($: EngineInterface) => {
  const now = await $.clock.now()
  try {
    const [project, issues, labels] = await Promise.all([
      glab($, 'projects/:id'),
      glab($, 'projects/:id/issues?state=opened&per_page=100'),
      glab($, 'projects/:id/labels?per_page=100'),
    ])
    await update($, data, () => ({
      project: (project as { name: string }).name,
      issues: (issues as { iid: number; title: string; labels: string[]; updated_at: string }[]).map(one => ({
        iid: one.iid,
        title: one.title,
        labels: one.labels,
        updatedAt: one.updated_at,
      })),
      labels: (labels as Label[]).map(({ name, color }) => ({ name, color })),
      isFixture: false,
      note: '',
    }))
  } catch (err) {
    await update($, data, () => ({
      project: 'demo-project',
      issues: fixtureIssues(now),
      labels: FIXTURE_LABELS,
      isFixture: true,
      note: String(err instanceof Error ? err.message : err).slice(0, 80),
    }))
  }
}

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ink = (hex: string) => {
  const l = luminance(hex)
  return (l + 0.05) / 0.05 >= 1.05 / (l + 0.05) ? '#000000' : '#ffffff'
}
const lighter = (hex: string) =>
  '#' +
  [1, 3, 5]
    .map(i => Math.round((parseInt(hex.slice(i, i + 2), 16) + 255) / 2).toString(16).padStart(2, '0'))
    .join('')
const colorOf = (labels: Label[], name: string) => {
  const color = labels.find(one => one.name === name)?.color ?? ''
  return /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : GREY
}
const ago = (ms: number) => {
  const m = Math.floor(ms / 60_000)
  if (m < 60) return m < 1 ? 'now' : `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h`
  const d = Math.floor(h / 24)
  if (d < 30) return `${d}d`
  return d < 365 ? `${Math.floor(d / 30)}mo` : `${Math.floor(d / 365)}y`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'issues-proto', description: 'PROTOTYPE: open/close the gitlab-issues pane variants' })
    void load($)
    return next(e)
  })

  on('command.run', { command: 'issues-proto' }, async $ => {
    if ((await $.ui.panes()).some(pane => pane.id === PANE)) {
      await $.ui.close({ id: PANE })
      return { text: 'Prototype pane closed.' }
    }
    await $.ui.open({ id: PANE, title: 'Issues (prototype)', columns: 72 })
    return { text: 'Prototype pane opened: switch variants with ‹ › in its header.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const isTerminal = e.surface === 'terminal'
    const snap = await read($, data)
    const current = await read($, variant)
    const selected = await read($, filter)
    const now = await $.clock.now()
    const capIndex = (await read($, caps)) % CAPS.length
    const [capL, capR, capName] = CAPS[capIndex]!
    const index = Math.max(0, VARIANTS.findIndex(([key]) => key === current))
    const [key, name] = VARIANTS[index]!

    // A rule that never wraps: a wide line clipped by its box, whatever the pane width.
    const rule = (
      <Box height={1} overflow="hidden">
        <Box width={400} flexShrink={0}>
          <Text dimColor wrap="clip">
            {'─'.repeat(400)}
          </Text>
        </Box>
      </Box>
    )

    // The one chip: labels in rows and filters in the bar. Scoped labels split in two tones.
    // filled=false is the quiet form (colored dot + text) for an inactive filter.
    // chipText is Text only, so it can sit inside a Button (Desktop refuses a Box there);
    // chip frames it for rows, with a round border on Desktop.
    const chipText = (label: string, opts: { count?: number; filled?: boolean; framed?: boolean } = {}) => {
      const color = colorOf(snap?.labels ?? [], label)
      const count = opts.count === undefined ? '' : ` ${opts.count}`
      if (opts.filled === false)
        return (
          <Text>
            <Text color={color}>● </Text>
            <Text dimColor>{`${label}${count}`}</Text>
          </Text>
        )
      const cut = label.lastIndexOf('::')
      const parts = cut < 0 ? [[label + count, color]] : [[label.slice(0, cut), color], [label.slice(cut + 2) + count, lighter(color)]]
      const last = parts[parts.length - 1]![1]!
      return (
        <Text>
          {isTerminal && <Text color={color}>{capL}</Text>}
          {parts.map(([text, bg], i) => (
            // framed: the Box behind already paints the first tone, edge to edge
            <Text backgroundColor={opts.framed && i === 0 ? undefined : bg} color={ink(bg!)} bold size="footnote">
              {opts.framed ? text : ` ${text} `}
            </Text>
          ))}
          {isTerminal && <Text color={last}>{capR}</Text>}
        </Text>
      )
    }
    const chip = (label: string) => (
      <Box
        flexShrink={0}
        paddingY={0}
        paddingX={isTerminal ? 0 : 'xs'}
        {...(isTerminal
          ? {}
          : { borderStyle: 'round', borderColor: colorOf(snap?.labels ?? [], label), backgroundColor: colorOf(snap?.labels ?? [], label) })}
      >
        {chipText(label, { framed: !isTerminal })}
      </Box>
    )

    const switcher = (
      <Box gap={1} flexShrink={0}>
        <Button key="prev" plain onPress={() => update($, variant, () => VARIANTS[(index + VARIANTS.length - 1) % VARIANTS.length]![0])}>
          <Text color={AMBER}>‹</Text>
        </Button>
        <Text inverse>{` ${key} · ${name} `}</Text>
        <Button key="next" plain onPress={() => update($, variant, () => VARIANTS[(index + 1) % VARIANTS.length]![0])}>
          <Text color={AMBER}>›</Text>
        </Button>
        {isTerminal && (
          <Button key="caps" plain onPress={() => update($, caps, n => (n + 1) % CAPS.length)}>
            <Text dimColor>{`chip: ${capName} ›`}</Text>
          </Button>
        )}
        <Button key="reload" plain onPress={() => load($)}>
          <Text dimColor>↻</Text>
        </Button>
      </Box>
    )
    const frame = (body: RenderChildren) => (
      <Box flexDirection="column">
        <Box flexWrap="wrap" justifyContent="space-between" columnGap={2}>
          <Text bold>{(snap ? `Issues · ${snap.project}` : 'Issues') + ` · rev ${REV}`}</Text>
          {switcher}
        </Box>
        {snap?.isFixture && <Text color={AMBER} dimColor wrap="truncate-end">{`dati finti (glab: ${snap.note})`}</Text>}
        {rule}
        {body}
      </Box>
    )
    if (!snap) return frame(<Text dimColor>Loading…</Text>)

    const issues = snap.issues
    const counts = new Map<string, number>()
    for (const one of issues) for (const l of one.labels) counts.set(l, (counts.get(l) ?? 0) + 1)
    const byCount = (names: string[]) => names.sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b))
    const shown = selected === null ? issues : issues.filter(one => one.labels.includes(selected))
    const toggle = (label: string | null) => update($, filter, prev => (prev === label ? null : label))
    const filterBar = (names: string[]) => (
      <Box flexWrap="wrap" columnGap={1} rowGap={0}>
        <Button key="f:all" plain onPress={() => toggle(null)}>
          {selected === null ? (
            <Text inverse bold>{` all ${issues.length} `}</Text>
          ) : (
            <Text dimColor>{`all ${issues.length}`}</Text>
          )}
        </Button>
        {byCount(names).map(label => (
          <Button key={`f:${label}`} plain onPress={() => toggle(label)}>
            {chipText(label, { count: counts.get(label) ?? 0, filled: selected === label })}
          </Button>
        ))}
      </Box>
    )
    const empty = <Text dimColor>{selected === null ? 'No open issues.' : 'No open issues with this label.'}</Text>
    const numberWidth = Math.max(...issues.map(one => String(one.iid).length + 1), 2)

    // A · Schede: one bordered card per issue, no rules; # and title on top, chips under.
    if (key === 'A')
      return frame(
        <Box flexDirection="column" gap={0}>
          {filterBar([...counts.keys()])}
          <Box flexDirection="column" overflowY={isTerminal ? 'scroll' : undefined}>
            {shown.length === 0
              ? empty
              : shown.map(one => (
                  <Box flexDirection="column" borderStyle="round" borderColor={GREY} borderDimColor paddingX={1}>
                    <Box gap={1}>
                      <Text color={AMBER} bold>{`#${one.iid}`}</Text>
                      <Box flexGrow={1} flexShrink={1}>
                        <Text bold wrap="wrap">{one.title}</Text>
                      </Box>
                    </Box>
                    <Box flexWrap="wrap" justifyContent="space-between" columnGap={2}>
                      <Box flexWrap="wrap" columnGap={1} flexShrink={1}>
                        {one.labels.map(l => chip(l))}
                      </Box>
                      <Text dimColor>{ago(now - Date.parse(one.updatedAt))}</Text>
                    </Box>
                  </Box>
                ))}
          </Box>
        </Box>,
      )

    // B · Lista densa: one line per issue, labels as colored dots, zebra rows; the filter bar is the legend.
    if (key === 'B')
      return frame(
        <Box flexDirection="column">
          {filterBar([...counts.keys()])}
          {rule}
          <Box flexDirection="column" overflowY={isTerminal ? 'scroll' : undefined}>
            {shown.length === 0
              ? empty
              : shown.map((one, i) => (
                  <Box gap={1} backgroundColor={i % 2 === 1 ? 'userMessageBackground' : undefined}>
                    <Box width={numberWidth + 1} justifyContent="flex-end" flexShrink={0}>
                      <Text color={AMBER} bold>{`#${one.iid}`}</Text>
                    </Box>
                    <Box flexGrow={1} flexShrink={1}>
                      <Text bold wrap="truncate-end">{one.title}</Text>
                    </Box>
                    <Box flexShrink={0}>
                      {one.labels.map(l => (
                        <Text color={colorOf(snap.labels, l)}>●</Text>
                      ))}
                    </Box>
                    <Box width={4} justifyContent="flex-end" flexShrink={0}>
                      <Text dimColor>{ago(now - Date.parse(one.updatedAt))}</Text>
                    </Box>
                  </Box>
                ))}
          </Box>
        </Box>,
      )

    // C · Per triage: sections by triage state, each headed by its chip; rows show the other labels.
    const groups = [...TRIAGE, '']
      .map(state => ({
        state,
        items: shown.filter(one => (state === '' ? !one.labels.some(l => TRIAGE.includes(l)) : one.labels.includes(state))),
      }))
      .filter(group => group.items.length > 0)
    return frame(
      <Box flexDirection="column">
        {filterBar([...counts.keys()].filter(l => !TRIAGE.includes(l)))}
        <Box flexDirection="column" overflowY={isTerminal ? 'scroll' : undefined}>
          {groups.length === 0
            ? empty
            : groups.map(group => (
                <Box flexDirection="column" marginTop={1}>
                  <Box gap={1}>
                    {group.state === '' ? <Text bold>untriaged</Text> : chip(group.state)}
                    <Text dimColor>{group.items.length}</Text>
                  </Box>
                  {rule}
                  {group.items.map(one => (
                    <Box flexDirection="column" paddingLeft={1}>
                      <Box gap={1}>
                        <Box width={numberWidth + 1} flexShrink={0}>
                          <Text color={AMBER} bold size="heading">{`#${one.iid}`}</Text>
                        </Box>
                        <Box flexGrow={1} flexShrink={1}>
                          <Text bold size="heading" wrap="wrap">{one.title}</Text>
                        </Box>
                      </Box>
                      <Box paddingLeft={numberWidth + 2} flexWrap="wrap" columnGap={1}>
                        {one.labels.filter(l => !TRIAGE.includes(l)).map(l => chip(l))}
                        <Text dimColor>{`· ${ago(now - Date.parse(one.updatedAt))}`}</Text>
                      </Box>
                    </Box>
                  ))}
                </Box>
              ))}
        </Box>
      </Box>,
    )
  })
}
