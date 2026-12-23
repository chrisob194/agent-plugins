import { expect, test } from 'claude-code/testing'

import {
  DAY,
  SURFACES,
  TRACKERS,
  type Tracker,
  CLI,
  exactly,
  leaf,
  PANE,
  BAND,
  issue,
  ISSUES,
  setup,
  newWorld,
  withOptions,
  picker,
} from './world'

// The Issues tab: its cards and filters, the tracker and settings behind it, and what refreshes it.

const AMBER = '#f0b35a'
const GREY = '#888888'
// A row chip's text: padded on the terminal, bare on Desktop where its Box paints the color.
const chipText = (surface: string, text: string) => (surface === 'terminal' ? ` ${text} ` : text)

for (const tracker of TRACKERS)
  test(`${tracker}: each issue is a card: bold amber number, bold title, chips and compact age`, async ($, on) => {
    await setup($, on, newWorld(tracker))
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: /^my-project$/ })).toBeDefined()
      const number = await ui.find({ type: 'Text', text: '#40' })
      expect(number?.props.color).toBe(AMBER)
      expect(number?.props.bold).toBe(true)
      const title = await ui.find({ type: 'Text', text: 'Crash when the config file is empty' })
      expect(title?.props.bold).toBe(true)
      expect(await ui.find({ type: 'Text', text: chipText(surface, 'ready-for-agent') })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^2d$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^8d$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^new$/ })).toBeUndefined()
      const cards = (await ui.findAll({ type: 'Box' })).filter(
        box => box.props.borderStyle === 'round' && box.props.borderColor === GREY,
      )
      expect(cards).toHaveLength(3)
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: label colors are normalized to #rrggbb`, async ($, on) => {
    await setup($, on, newWorld(tracker))
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      const dots = await ui.findAll({ type: 'Text', text: '● ' })
      expect(dots.map(one => one.props.color)).toContain('#428bca')
      await ui.unmount()
    }
  })

test('github: issues come from gh issue list (no pull requests), never gh api', async ($, on) => {
  const world = newWorld('github')
  await setup($, on, world)
  expect(world.calls).toContainEqual([
    'gh',
    'issue',
    'list',
    '--state',
    'open',
    '--limit',
    '100',
    '--json',
    'number,title,labels,updatedAt',
  ])
  expect(world.calls).toContainEqual(['gh', 'label', 'list', '--limit', '100', '--json', 'name,color'])
  expect(world.calls).toContainEqual(['gh', 'repo', 'view', '--json', 'name,defaultBranchRef'])
  expect(world.calls.filter(argv => argv[1] === 'api')).toEqual([])
})

test('tracker auto: a github.com remote reads GitHub, gitlab.com and self-hosted read GitLab', async ($, on) => {
  const world = newWorld('github')
  const { clock } = await setup($, on, world)
  expect(world.calls.map(argv => argv[0])).toEqual(['gh', 'gh', 'gh', 'gh', 'gh'])
  for (const [remote, cli] of [
    ['git@gitlab.com:team/my-project.git', 'glab'],
    ['ssh://git@git.corp.example:2222/team/my-project.git', 'glab'],
    ['https://github.com/team/my-project', 'gh'],
  ] as const) {
    world.remote = remote
    world.calls = []
    await clock.advance(61_000)
    await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
    await clock.settle()
    expect(world.calls.map(argv => argv[0])).toContain(cli)
    expect(new Set(world.calls.map(argv => argv[0])).size).toBe(1)
  }
})

test('tracker auto with no remote falls back to GitLab', async ($, on) => {
  const world = newWorld()
  world.remote = null
  await setup($, on, world)
  expect(world.calls.map(argv => argv[0])).toEqual(['glab', 'glab', 'glab', 'glab', 'glab'])
})

test('an explicit tracker in the merged settings wins over the remote', async ($, on) => {
  const world = newWorld('github')
  world.pluginConfigs = withOptions({ tracker: 'gitlab' })
  await setup($, on, world)
  expect(world.calls.map(argv => argv[0])).toEqual(['glab', 'glab', 'glab', 'glab', 'glab'])
})

test(
  'the tracker option given at load applies when the settings hold none',
  { options: { tracker: 'github' } },
  async ($, on) => {
    const world = newWorld('gitlab')
    await setup($, on, world)
    expect(world.calls.map(argv => argv[0])).toEqual(['gh', 'gh', 'gh', 'gh', 'gh'])
  },
)

test('a settings change mid-session applies at the next refresh', async ($, on) => {
  const world = newWorld('github')
  const { clock } = await setup($, on, world)
  expect(world.calls.map(argv => argv[0])).toEqual(['gh', 'gh', 'gh', 'gh', 'gh'])
  world.pluginConfigs = withOptions({ tracker: 'gitlab' })
  world.calls = []
  await clock.advance(61_000)
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  await clock.settle()
  expect(world.calls.map(argv => argv[0])).toEqual(['glab', 'glab', 'glab', 'glab', 'glab'])
})

test(
  'an option removed from the settings mid-session falls back to its default, not the load-time value',
  { options: { tracker: 'gitlab' } },
  async ($, on) => {
    const world = newWorld('github')
    world.pluginConfigs = withOptions({ tracker: 'gitlab' })
    const { clock } = await setup($, on, world)
    expect(world.calls.map(argv => argv[0])).toEqual(['glab', 'glab', 'glab', 'glab', 'glab'])
    world.pluginConfigs = withOptions({})
    world.calls = []
    await clock.advance(61_000)
    await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
    await clock.settle()
    expect(world.calls.map(argv => argv[0])).toEqual(['gh', 'gh', 'gh', 'gh', 'gh'])
  },
)

test('settings.local.json wins over settings.json, which wins over the user settings, option by option', async ($, on) => {
  const world = newWorld('github')
  world.otherConfigs = {
    user: withOptions({ tracker: 'gitlab', implementModel: 'haiku', triageModel: 'haiku', wayfindModel: 'haiku' }),
    project: withOptions({ tracker: 'github', implementModel: 'sonnet', triageModel: 'sonnet' }),
  }
  world.pluginConfigs = withOptions({ implementModel: 'session' })
  world.issues = [...ISSUES, issue(50, 'Map the export rewrite', ['wayfinder:map'], DAY)]
  await setup($, on, world)
  expect(world.calls[0]?.[0]).toBe('gh')
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    for (const [number, model] of [
      [40, 'session'],
      [35, 'sonnet'],
      [50, 'haiku'],
    ] as const) {
      await ui.press({ key: `action:${number}` })
      expect((await picker(ui))?.props.value).toBe(model)
      await ui.press({ key: `cancel:${number}` })
    }
    await ui.unmount()
  }
})

test('a --plugin-dir key (issues@inline) is read too', async ($, on) => {
  const world = newWorld('github')
  world.pluginConfigs = {
    'other@agent-plugins': { options: { tracker: 'github' } },
    'issues@inline': { options: { tracker: 'gitlab' } },
  }
  await setup($, on, world)
  expect(world.calls.map(argv => argv[0])).toEqual(['glab', 'glab', 'glab', 'glab', 'glab'])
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
  world.issues = ISSUES.filter(one => one.number !== 40)
  await $.tool.call({ tool: 'Bash', command: 'glab issue close 40' })
  await clock.settle()
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(
      await ui.find({ type: 'Text', text: 'No open issues with this label.' }),
      'No open issues with this label.',
    ).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^ bug 0 $/ }), ' bug 0 ').toBeDefined()
    await ui.unmount()
  }
})

for (const tracker of TRACKERS)
  test(`${tracker}: the summary row shows the open count and the triage label counts`, async ($, on) => {
    await setup($, on, newWorld(tracker))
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

test('custom triage labels drive the summary row and the action buttons', async ($, on) => {
  const world = newWorld('github')
  world.pluginConfigs = withOptions({
    needsTriageLabel: 'bug',
    readyForAgentLabel: 'agent-ready',
    readyForHumanLabel: 'enhancement',
    wayfinderMapLabel: 'weight::2',
  })
  world.issues = [
    issue(40, 'Crash when the config file is empty', ['ready-for-agent'], 2 * DAY),
    issue(41, 'Retry the export', ['agent-ready'], DAY),
    issue(42, 'Map the rewrite', ['weight::2'], DAY),
    issue(43, 'Odd crash', ['bug'], DAY),
    issue(44, 'Nicer docs', ['enhancement'], DAY),
  ]
  await setup($, on, world)
  for (const surface of SURFACES) {
    const band = await $.ui.mount({ ...BAND, surface })
    expect(await band.find({ type: 'Text', text: /1 bug/ })).toBeDefined()
    expect(await band.find({ type: 'Text', text: /1 agent-ready/ })).toBeDefined()
    expect(await band.find({ type: 'Text', text: /1 enhancement/ })).toBeDefined()
    expect(await band.find({ type: 'Text', text: /ready-for-agent/ })).toBeUndefined()
    const squares = await band.findAll({ type: 'Text', text: '■' })
    expect(squares.map(one => one.props.color)).toEqual(['#1f1f1f', '#aa00aa', '#f0f0a0'])
    await band.unmount()

    const pane = await $.ui.mount({ ...PANE, surface })
    const buttons = (await pane.findAll({ type: 'Button' })).filter(one => String(one.key).startsWith('action:'))
    expect(buttons.map(one => one.key)).toEqual(['action:41', 'action:42', 'action:43'])
    await pane.press({ key: 'action:41' })
    expect(await pane.find({ type: 'Text', text: 'Clear and implement' })).toBeDefined()
    await pane.press({ key: 'cancel:41' })
    await pane.unmount()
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

for (const tracker of TRACKERS)
  test(`${tracker}: a Bash ${CLI[tracker]} issue create refreshes and marks the new issue; ls does not`, async ($, on) => {
    const cli = CLI[tracker]
    const world = newWorld(tracker)
    const { clock, toolIds } = await setup($, on, world)
    expect(world.issueCalls).toBe(1)

    await $.tool.call({ tool: 'Bash', command: 'ls' })
    await clock.settle()
    expect(world.issueCalls).toBe(1)

    world.issues = [issue(42, 'Add retry to the export job', ['enhancement', 'needs-triage'], 0), ...ISSUES]
    await $.tool.call({ tool: 'Bash', command: `${cli} issue create --title "Add retry"` })
    await clock.settle()
    expect(world.issueCalls).toBe(2)

    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: /^new$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: new RegExp(`after ${cli} issue create`) })).toBeDefined()
      expect(await ui.findAll({ type: 'Text', text: /^new$/ })).toHaveLength(1)
      await ui.unmount()

      const row = await $.ui.mount({
        plugin: 'issues',
        surface,
        component: 'ToolUse',
        requestId: toolIds[1]!,
        props: {
          tool_use_id: toolIds[1]!,
          tool: 'Bash',
          input: { command: `${cli} issue create --title "Add retry"` },
          isRunning: false,
          isErrored: false,
          isInterrupted: false,
        },
      })
      expect(await row.find({ type: 'Text', text: `⎿ issues: pane refreshed (${cli} command detected)` })).toBeDefined()
      await row.unmount()
    }
  })

const RECOGNIZED = {
  github: {
    yes: [
      'gh issue list',
      'gh issue close 3',
      'gh api repos/team/my-project/issues/3/comments',
      'cd x && gh issue edit 3 --add-label bug',
      'gh pr create --fill',
      'gh pr list',
      'gh api repos/team/my-project/pulls/3/reviews',
      'git push -u origin 5-fix',
      'git -C /repo push',
      'gh run list',
      'gh run watch 123',
      'gh api repos/team/my-project/actions/runs',
    ],
    no: [
      'glab issue list',
      'glab mr list',
      'glab ci status',
      'gh repo view',
      'gh api repos/team/my-project/commits',
      'echo high issue',
      'git status',
      'echo git pushed',
    ],
  },
  gitlab: {
    yes: [
      'glab issue list',
      'glab issue close 3',
      'glab api projects/:id/issues/3/notes',
      'glab mr list',
      'glab mr create --fill',
      'glab api projects/:id/merge_requests/3/notes',
      'git push',
      'glab ci status',
      'glab ci view',
      'glab pipeline list',
      'glab api projects/:id/pipelines/3/jobs',
    ],
    no: [
      'gh issue list',
      'gh pr list',
      'gh run list',
      'glab repo view',
      'glab api projects/:id/repository/commits',
      'git commit -m push',
    ],
  },
}

for (const tracker of TRACKERS)
  test(`${tracker}: the driver recognizes only its own CLI's issue commands`, async ($, on) => {
    const world = newWorld(tracker)
    const { clock } = await setup($, on, world)
    for (const command of RECOGNIZED[tracker].no) {
      await $.tool.call({ tool: 'Bash', command })
      await clock.settle()
    }
    expect(world.issueCalls, 'no refresh').toBe(1)
    for (const command of RECOGNIZED[tracker].yes) {
      await $.tool.call({ tool: 'Bash', command })
      await clock.settle()
    }
    expect(world.issueCalls).toBe(1 + RECOGNIZED[tracker].yes.length)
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

test('a refused session swap triggers no refresh', async ($, on) => {
  const world = newWorld()
  on('session.load', () => ({ skip: 'vetoed' }))
  const { clock } = await setup($, on, world)
  const result = await $.session.load({ messages: [] })
  await clock.settle()
  expect(result.skip).toBe('vetoed')
  expect(world.issueCalls).toBe(1)
})

// shortcut: the kit cannot mint a session.load { id }, so the swap's restart runs via session.start; revisit when it can
test(
  'restarting the checks leaves one timer: one timed fetch per interval',
  { options: { refreshMinutes: 2 } },
  async ($, on) => {
    const world = newWorld()
    const { clock } = await setup($, on, world)
    await clock.advance(60_000)
    for (let i = 0; i < 3; i++) {
      await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
      await clock.settle()
    }
    const before = world.issueCalls
    for (const surface of SURFACES) {
      const pane = await $.ui.mount({ ...PANE, surface })
      expect(await pane.find({ type: 'Text', text: /next check in 2 min/ })).toBeDefined()
      expect(await pane.find({ type: 'Text', text: /Loading open issues/ })).toBeUndefined()
      expect(await leaf(pane, '#40')).toBeDefined()
      await pane.unmount()
      const band = await $.ui.mount({ ...BAND, surface })
      expect(await band.find({ type: 'Text', text: exactly('3 open') })).toBeDefined()
      await band.unmount()
    }
    // the timed check runs when the footer said, once, and not at the first timer's tick
    await clock.advance(2 * 60_000 - 1)
    await clock.settle()
    expect(world.issueCalls).toBe(before)
    await clock.advance(1)
    await clock.settle()
    expect(world.issueCalls).toBe(before + 1)
  },
)

const ERRORS: readonly (readonly [Tracker, string, string])[] = [
  ['gitlab', 'missing', 'glab is not installed (or not on PATH).'],
  ['gitlab', 'timeout', 'GitLab API error: glab did not answer in time.'],
  [
    'gitlab',
    'Unable to expand placeholder in path: none of the git remotes configured for this repository point to a known GitLab host. Please use `glab auth login` to authenticate.',
    'No GitLab remote in this folder.',
  ],
  [
    'gitlab',
    'GET https://gitlab.com/api/v4/projects/1: 401 {message: 401 Unauthorized}',
    'glab is not logged in: run glab auth login.',
  ],
  [
    'gitlab',
    'GET https://gitlab.com/api/v4/projects/1/issues: 500 Internal Server Error',
    'GitLab API error: GET https://gitlab.com/api/v4/projects/1/issues: 500 Internal Server Error',
  ],
  ['github', 'missing', 'gh is not installed (or not on PATH).'],
  ['github', 'timeout', 'GitHub API error: gh did not answer in time.'],
  [
    'github',
    'none of the git remotes configured for this repository point to a known GitHub host. To tell gh about a new GitHub host, please use `gh auth login`',
    'No GitHub remote in this folder.',
  ],
  ['github', 'no git remotes found', 'No GitHub remote in this folder.'],
  [
    'github',
    'To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.',
    'gh is not logged in: run gh auth login.',
  ],
  ['github', 'HTTP 401: Bad credentials (https://api.github.com/graphql)', 'gh is not logged in: run gh auth login.'],
  [
    'github',
    "GraphQL: Could not resolve to a Repository with the name 'team/my-project'. (repository)",
    "GitHub API error: GraphQL: Could not resolve to a Repository with the name 'team/my-project'. (repository)",
  ],
]

for (const [tracker, failure, message] of ERRORS) {
  test(`${tracker} error state: ${message}`, async ($, on) => {
    const world = newWorld(tracker)
    const { clock } = await setup($, on, world)
    world.failure = failure
    await $.tool.call({ tool: 'Bash', command: `${CLI[tracker]} issue list` })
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
