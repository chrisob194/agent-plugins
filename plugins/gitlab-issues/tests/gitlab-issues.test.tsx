import { expect, mock, test } from 'claude-code/testing'
import type { On, SessionInfo, SessionState } from 'claude-code'
import type { TestBody } from 'claude-code/testing'

const NOW = Date.parse('2026-12-21T12:00:00Z')
const HOUR = 3_600_000
const DAY = 24 * HOUR
const SURFACES = ['terminal', 'desktop'] as const
const AMBER = '#f0b35a'
const GREY = '#888888'

// A row chip's text: padded on the terminal, bare on Desktop where its Box paints the color.
const chipText = (surface: string, text: string) => (surface === 'terminal' ? ` ${text} ` : text)

type Mounted = { findAll: (query: { type: string; text: RegExp }) => Promise<{ props: Record<string, unknown> }[]> }
// The innermost Text showing exactly this: a chip's wrapping Text shows the same words.
const leaf = async (ui: Mounted, text: string) =>
  (await ui.findAll({ type: 'Text', text: new RegExp(`^${text}$`) })).at(-1)

const PANE = {
  plugin: 'gitlab-issues',
  component: 'Pane',
  requestId: 'gitlab-issues',
  props: {
    title: 'Issues',
    isFocused: false,
    bodyColumns: 70,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const BAND = {
  plugin: 'gitlab-issues',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

const LABELS = [
  { name: 'bug', color: '#1f1f1f' },
  { name: 'enhancement', color: '#f0f0a0' },
  { name: 'needs-triage', color: '#e17d0f' },
  { name: 'ready-for-agent', color: '#428bca' },
  { name: 'ready-for-human', color: '#5cb85c' },
  { name: 'weight::2', color: '#6699cc' },
]

const issue = (iid: number, title: string, labels: string[], age: number) => ({
  iid,
  title,
  labels,
  updated_at: new Date(NOW - age).toISOString(),
})

const ISSUES = [
  issue(40, 'Crash when the config file is empty', ['bug', 'ready-for-agent', 'weight::2'], 2 * DAY),
  issue(37, 'Rename the settings command to config', ['enhancement', 'ready-for-human'], 3 * DAY),
  issue(35, 'Document the install script on Windows', ['needs-triage'], 8 * DAY),
]

type World = {
  issues: unknown[]
  // stderr of a failing glab, or 'missing' when glab cannot start
  failure?: string
  // resolves a held issues call, when set
  hold?: Promise<void>
  issueCalls: number
  // the commands $.command.list() answers
  commands: string[]
  status: SessionState['status']
  // the command whose run rejects, when set
  failing?: string
}

const setup = async ($: Parameters<TestBody>[0], on: On, world: World) => {
  const clock = mock.clock(on, { now: NOW })
  const toolIds: string[] = []
  const runs: string[] = []
  const toasts: string[] = []
  on('command.register', () => ({ value: { command: 'issues' } }))
  on('command.list', () => ({
    value: world.commands.map(name => ({ name, description: '', source: 'plugin' as const })),
  }))
  on('command.run', (_, e) => {
    // a throwing hook is skipped, the call goes unanswered, so $.command.run rejects
    if (e.command === world.failing) throw new Error(`${e.command} broke`)
    runs.push(`/${e.command} ${e.args}`.trim())
    return { text: '' }
  })
  on('session.info', () => ({ value: { state: { status: world.status } } as SessionInfo }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', (_, e) => {
    toolIds.push(e.tool_use_id)
    return { result: {} }
  })
  on('process.run', async (_, e) => {
    expect(e.argv[0]).toBe('glab')
    if (world.failure === 'missing') return { deny: 'spawn glab ENOENT' }
    if (world.failure === 'timeout') return { deny: 'glab api timed out after 60000 ms' }
    const endpoint = String(e.argv[2])
    if (endpoint.includes('/issues')) {
      world.issueCalls += 1
      await world.hold
    }
    const ok = (body: unknown) => ({
      value: {
        exitCode: 0,
        stdout: JSON.stringify(body),
        stderr: '',
        isStdoutTruncated: false,
        isStderrTruncated: false,
      },
    })
    if (world.failure !== undefined)
      return {
        value: {
          exitCode: 1,
          stdout: '',
          stderr: world.failure,
          isStdoutTruncated: false,
          isStderrTruncated: false,
        },
      }
    if (endpoint.includes('/issues')) return ok(world.issues)
    if (endpoint.includes('/labels')) return ok(LABELS)
    return ok({ name: 'my-project' })
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()

  return { clock, toolIds, runs, toasts }
}

const SKILLS = ['mattpocock-skills:triage', 'mattpocock-skills:implement', 'mattpocock-skills:wayfinder']
const newWorld = (): World => ({ issues: [...ISSUES], issueCalls: 0, commands: [...SKILLS], status: 'idle' })

test('each issue is a card: bold amber number, bold title, chips and compact age', async ($, on) => {
  await setup($, on, newWorld())
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^Issues · my-project$/ }))).toBeDefined()
    const number = await ui.find({ type: 'Text', text: '#40' })
    expect(number?.props.color).toBe(AMBER)
    expect(number?.props.bold).toBe(true)
    const title = await ui.find({ type: 'Text', text: 'Crash when the config file is empty' })
    expect(title?.props.bold).toBe(true)
    expect((await ui.find({ type: 'Text', text: chipText(surface, 'ready-for-agent') }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^2d$/ }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^8d$/ }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^new$/ }))).toBeUndefined()
    const cards = (await ui.findAll({ type: 'Box' })).filter(
      box => box.props.borderStyle === 'round' && box.props.borderColor === GREY,
    )
    expect(cards).toHaveLength(3)
    await ui.unmount()
  }
})

test('separators never wrap: one fixed rule clipped by a one-row box, at any width', async ($, on) => {
  await setup($, on, newWorld())
  const seen = new Set<string>()
  for (const surface of SURFACES)
    for (const bodyColumns of [10, 70, 200]) {
      const ui = await $.ui.mount({ ...PANE, surface, props: { ...PANE.props, bodyColumns } })
      const rules = await ui.findAll({ type: 'Text', text: /─/ })
      expect(rules.length).toBeGreaterThan(0)
      for (const rule of rules) {
        expect(rule.props.wrap).toBe('clip')
        seen.add(rule.text)
      }
      const clips = (await ui.findAll({ type: 'Box' })).filter(
        box => box.props.height === 1 && box.props.overflow === 'hidden',
      )
      expect(clips).toHaveLength(rules.length)
      await ui.unmount()
    }
  expect(seen.size).toBe(1)
})

test('row chips: half-block caps on the terminal, a round colored box on Desktop', async ($, on) => {
  await setup($, on, newWorld())
  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const left = await terminal.findAll({ type: 'Text', text: '▐' })
  const right = await terminal.findAll({ type: 'Text', text: '▌' })
  expect(left.map(one => one.props.color)).toContain('#1f1f1f')
  expect(right.map(one => one.props.color)).toContain('#1f1f1f')
  expect((await leaf(terminal, ' bug '))?.props.backgroundColor).toBe('#1f1f1f')
  await terminal.unmount()

  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await desktop.find({ type: 'Text', text: '▐' })).toBeUndefined()
  const box = (await desktop.findAll({ type: 'Box' })).find(one => one.props.backgroundColor === '#1f1f1f')
  expect(box?.props.borderStyle).toBe('round')
  expect(box?.props.borderColor).toBe('#1f1f1f')
  await desktop.unmount()
})

test('only the terminal list scrolls on its own: other surfaces get no overflowY', async ($, on) => {
  await setup($, on, newWorld())
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const boxes = await ui.findAll({ type: 'Box' })
    const scrolling = boxes.filter(box => 'overflowY' in box.props)
    expect(scrolling.map(box => box.props.overflowY)).toEqual(surface === 'terminal' ? ['scroll'] : [])
    await ui.unmount()
  }
})

test('chip text is black or white by contrast with the label color', async ($, on) => {
  await setup($, on, newWorld())
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await leaf(ui, chipText(surface, 'bug')))?.props.color).toBe('#ffffff')
    expect((await leaf(ui, chipText(surface, 'enhancement')))?.props.color).toBe('#000000')
    await ui.unmount()
  }
})

test('a scoped label renders as two joined parts', async ($, on) => {
  await setup($, on, newWorld())
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const scope = await leaf(ui, chipText(surface, 'weight'))
    const value = await leaf(ui, chipText(surface, '2'))
    // Desktop: the chip's Box already paints the scope's tone
    expect(scope?.props.backgroundColor).toBe(surface === 'terminal' ? '#6699cc' : undefined)
    expect(value?.props.backgroundColor).toBe('#b3cce6')
    expect(await leaf(ui, chipText(surface, 'weight::2'))).toBeUndefined()
    await ui.unmount()
  }
})

test('filter chips count per label, filter the rows, and say when none match', async ($, on) => {
  const world = newWorld()
  const { clock } = await setup($, on, world)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^ all 3 $/ }))?.props.inverse, ' all 3 ').toBe(true)
    expect((await ui.find({ type: 'Text', text: /^enhancement 1$/ }))?.props.dimColor, 'enhancement 1').toBe(true)
    expect((await ui.find({ type: 'Text', text: /^bug 1$/ }))?.props.dimColor, 'bug 1').toBe(true)
    const dots = await ui.findAll({ type: 'Text', text: '● ' })
    expect(dots.map(one => one.props.color)).toContain('#1f1f1f')

    await ui.press({ key: 'label:enhancement' })
    expect(await ui.find({ type: 'Text', text: '#37' }), '#37').toBeDefined()
    expect(await ui.find({ type: 'Text', text: '#40' })).toBeUndefined()
    // the active filter is the filled chip, in a Button on Desktop too, so padded on both
    const active = await leaf(ui, ' enhancement 1 ')
    expect(active?.props.backgroundColor).toBe('#f0f0a0')
    expect(await ui.find({ type: 'Text', text: /^all 3$/ }), 'all 3').toBeDefined()

    await ui.press({ key: 'filter-all' })
    expect(await ui.find({ type: 'Text', text: '#40' })).toBeDefined()
    await ui.unmount()
  }

  // The only bug gets closed while the bug filter is selected.
  const picker = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await picker.press({ key: 'label:bug' })
  await picker.unmount()
  world.issues = ISSUES.filter(one => one.iid !== 40)
  await $.tool.call({ tool: 'Bash', command: 'glab issue close 40' })
  await clock.settle()
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: 'No open issues with this label.' }), 'No open issues with this label.').toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^ bug 0 $/ }), ' bug 0 ').toBeDefined()
    await ui.unmount()
  }
})

test('the summary row shows the open count and the triage label counts', async ($, on) => {
  await setup($, on, newWorld())
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: 'issues' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /3 open/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /1 needs-triage/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /1 ready-for-agent/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /1 ready-for-human/ })).toBeDefined()
    const squares = await ui.findAll({ type: 'Text', text: '■' })
    expect(squares.map(one => one.props.color)).toEqual(['#e17d0f', '#428bca', '#5cb85c'])
    await ui.unmount()
  }
})

test('the first refresh marks nothing new', async ($, on) => {
  await setup($, on, newWorld())
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /^new$/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('a Bash glab issue create refreshes and marks the new issue; ls does not', async ($, on) => {
  const world = newWorld()
  const { clock, toolIds } = await setup($, on, world)
  expect(world.issueCalls).toBe(1)

  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await clock.settle()
  expect(world.issueCalls).toBe(1)

  world.issues = [issue(42, 'Add retry to the export job', ['enhancement', 'needs-triage'], 0), ...ISSUES]
  await $.tool.call({ tool: 'Bash', command: 'glab issue create --title "Add retry"' })
  await clock.settle()
  expect(world.issueCalls).toBe(2)

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /^new$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /after glab issue create/ })).toBeDefined()
    expect(await ui.findAll({ type: 'Text', text: /^new$/ })).toHaveLength(1)
    await ui.unmount()

    const row = await $.ui.mount({
      plugin: 'gitlab-issues',
      surface,
      component: 'ToolUse',
      requestId: toolIds[1]!,
      props: {
        tool_use_id: toolIds[1]!,
        tool: 'Bash',
        input: { command: 'glab issue create --title "Add retry"' },
        isRunning: false,
        isErrored: false,
        isInterrupted: false,
      },
    })
    expect(
      await row.find({ type: 'Text', text: '⎿ issues: pane refreshed (glab command detected)' }),
    ).toBeDefined()
    await row.unmount()
  }
})

test('prompt submit refreshes only when the data is older than 60 s', async ($, on) => {
  const world = newWorld()
  const { clock } = await setup($, on, world)
  expect(world.issueCalls).toBe(1)

  await clock.advance(30_000)
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  await clock.settle()
  expect(world.issueCalls).toBe(1)

  await clock.advance(31_000)
  await $.prompt.submit({ text: 'hi again', wait: false, origin: { kind: 'composer' } })
  await clock.settle()
  expect(world.issueCalls).toBe(2)
})

test('the timed refresh runs at the configured interval', { options: { refreshMinutes: 2 } }, async ($, on) => {
  const world = newWorld()
  const { clock } = await setup($, on, world)
  await clock.advance(2 * 60_000)
  await clock.settle()
  expect(world.issueCalls).toBe(2)
})

const ERRORS = [
  ['missing', 'glab is not installed (or not on PATH).'],
  ['timeout', 'GitLab API error: glab did not answer in time.'],
  [
    'Unable to expand placeholder in path: none of the git remotes configured for this repository point to a known GitLab host. Please use `glab auth login` to authenticate.',
    'No GitLab remote in this folder.',
  ],
  ['GET https://gitlab.com/api/v4/projects/1: 401 {message: 401 Unauthorized}', 'glab is not logged in: run glab auth login.'],
  ['GET https://gitlab.com/api/v4/projects/1/issues: 500 Internal Server Error', 'GitLab API error: GET https://gitlab.com/api/v4/projects/1/issues: 500 Internal Server Error'],
] as const

for (const [failure, message] of ERRORS) {
  test(`error state: ${message}`, async ($, on) => {
    const world = newWorld()
    const { clock } = await setup($, on, world)
    world.failure = failure
    await $.tool.call({ tool: 'Bash', command: 'glab issue list' })
    await clock.settle()
    for (const surface of SURFACES) {
      const pane = await $.ui.mount({ ...PANE, surface })
      expect(await pane.find({ type: 'Text', text: message })).toBeDefined()
      expect(await pane.find({ type: 'Text', text: '#40' })).toBeUndefined()
      await pane.unmount()
      const band = await $.ui.mount({ ...BAND, surface })
      expect(await band.find({ type: 'Text', text: message })).toBeDefined()
      expect(await band.find({ type: 'Text', text: /open/ })).toBeUndefined()
      await band.unmount()
    }
  })
}

test('a trigger during an in-flight refresh causes at most one extra refresh', async ($, on) => {
  const world = newWorld()
  const { clock } = await setup($, on, world)
  let release = () => {}
  world.hold = new Promise(resolve => (release = resolve))

  await $.tool.call({ tool: 'Bash', command: 'glab issue create -t a' })
  await clock.settle()
  expect(world.issueCalls).toBe(2)
  await $.tool.call({ tool: 'Bash', command: 'glab issue create -t b' })
  await $.tool.call({ tool: 'Bash', command: 'glab issue close 3' })
  await $.tool.call({ tool: 'Bash', command: 'glab api projects/:id/issues/3/notes' })
  await clock.settle()
  expect(world.issueCalls).toBe(2)

  world.hold = undefined
  release()
  await clock.settle()
  expect(world.issueCalls).toBe(3)
})

test('a card gets the action button of its first label that has one; others get none', async ($, on) => {
  const world = newWorld()
  world.issues = [...ISSUES, issue(50, 'Map the export rewrite', ['wayfinder:map', 'needs-triage'], DAY)]
  await setup($, on, world)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const buttons = (await ui.findAll({ type: 'Button' })).filter(one => String(one.key).startsWith('action:'))
    expect(buttons.map(one => [one.key, one.props.variant])).toEqual([
      ['action:40', 'primary'],
      ['action:35', 'primary'],
      ['action:50', 'primary'],
    ])
    expect(await ui.find({ type: 'Text', text: '▶ Implement' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: '▶ Triage' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: '▶ Wayfind' })).toBeDefined()
    await ui.unmount()
  }
})

test('no action button when the first actionable label\'s skill is not among the commands', async ($, on) => {
  const world = newWorld()
  world.issues = [...ISSUES, issue(50, 'Map the export rewrite', ['wayfinder:map', 'needs-triage'], DAY)]
  world.commands = ['mattpocock-skills:triage']
  await setup($, on, world)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: '▶ Triage' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: '▶ Implement' })).toBeUndefined()
    expect(await ui.findAll({ type: 'Text', text: '▶ Triage' })).toHaveLength(1)
    await ui.unmount()
  }
})

test('the action asks in the card; Cancel closes it and runs nothing', async ($, on) => {
  const { runs } = await setup($, on, newWorld())
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'action:35' })
    expect(await ui.find({ type: 'Text', text: 'Clear this session and run /triage #35?' })).toBeDefined()
    await ui.press({ key: 'cancel:35' })
    expect(await ui.find({ type: 'Text', text: /Clear this session/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: '▶ Triage' })).toBeDefined()
    await ui.unmount()
  }
  expect(runs).toEqual([])
})

test('Clear and run clears the session, then runs the skill on the issue', async ($, on) => {
  const { runs, toasts } = await setup($, on, newWorld())
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'action:40' })
  expect(await ui.find({ type: 'Text', text: 'Clear this session and run /implement #40?' })).toBeDefined()
  await ui.press({ key: 'run:40' })
  expect(runs).toEqual(['/clear', '/mattpocock-skills:implement #40'])
  expect(toasts).toEqual([])
  expect(await ui.find({ type: 'Text', text: /Clear this session/ })).toBeUndefined()
  await ui.unmount()
})

for (const status of ['busy', 'waiting'] as const)
  test(`while the session is ${status} the run is refused with a toast, not queued`, async ($, on) => {
    const world = newWorld()
    const { runs, toasts } = await setup($, on, world)
    world.status = status
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'action:40' })
    await ui.press({ key: 'run:40' })
    expect(runs).toEqual([])
    expect(toasts).toEqual(['Claude is working: run /implement #40 again when the turn ends.'])
    await ui.unmount()
  })

test('a failing command shows its error as a toast', async ($, on) => {
  const world = newWorld()
  world.failing = 'mattpocock-skills:implement'
  const { runs, toasts } = await setup($, on, world)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'action:40' })
  await ui.press({ key: 'run:40' })
  expect(runs).toEqual(['/clear'])
  expect(toasts).toHaveLength(1)
  expect(toasts[0]).toMatch(/^\/implement #40 failed: ./)
  await ui.unmount()
})
