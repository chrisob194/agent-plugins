import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { TestBody } from 'claude-code/testing'

const NOW = Date.parse('2026-12-21T12:00:00Z')
const HOUR = 3_600_000
const DAY = 24 * HOUR
const SURFACES = ['terminal', 'desktop'] as const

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
}

const setup = async ($: Parameters<TestBody>[0], on: On, world: World) => {
  const clock = mock.clock(on, { now: NOW })
  const toolIds: string[] = []
  on('command.register', () => ({ value: { command: 'issues' } }))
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

  return { clock, toolIds }
}

const newWorld = (): World => ({ issues: [...ISSUES], issueCalls: 0 })

test('rows show number, title, chips and relative update time', async ($, on) => {
  await setup($, on, newWorld())
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^Issues · my-project$/ }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: '#40' }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: 'Crash when the config file is empty' }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^ ready-for-agent $/ }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: '2 days ago' }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: '1 week ago' }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^new$/ }))).toBeUndefined()
    await ui.unmount()
  }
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
    expect((await ui.find({ type: 'Text', text: /^ bug $/ }))?.props.color).toBe('#ffffff')
    expect((await ui.find({ type: 'Text', text: /^ enhancement $/ }))?.props.color).toBe('#000000')
    await ui.unmount()
  }
})

test('a scoped label renders as two joined parts', async ($, on) => {
  await setup($, on, newWorld())
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const scope = await ui.find({ type: 'Text', text: /^ weight $/ })
    const value = await ui.find({ type: 'Text', text: /^ 2 $/ })
    expect(scope?.props.backgroundColor).toBe('#6699cc')
    expect(value?.props.backgroundColor).toBeDefined()
    expect(value?.props.backgroundColor).not.toBe('#6699cc')
    expect(await ui.find({ type: 'Text', text: /^ weight::2 $/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('filter chips count per label, filter the rows, and say when none match', async ($, on) => {
  const world = newWorld()
  const { clock } = await setup($, on, world)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: '[all 3]' }), '[all 3]').toBeDefined()
    expect(await ui.find({ type: 'Text', text: '[enhancement 1]' }), '[enhancement 1]').toBeDefined()
    expect(await ui.find({ type: 'Text', text: '[bug 1]' }), '[bug 1]').toBeDefined()

    await ui.press({ key: 'label:enhancement' })
    expect(await ui.find({ type: 'Text', text: '#37' }), '#37').toBeDefined()
    expect(await ui.find({ type: 'Text', text: '#40' })).toBeUndefined()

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
    expect(await ui.find({ type: 'Text', text: '[bug 0]' }), '[bug 0]').toBeDefined()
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
