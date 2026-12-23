import { expect, test } from 'claude-code/testing'

import {
  HOUR,
  SURFACES,
  TRACKERS,
  REMOTE,
  CLI,
  REFRESH_CALLS,
  exactly,
  type Mounted,
  leaf,
  PANE,
  BAND,
  MERGE_REQUESTS,
  MR_URL,
  history,
  pipeline,
  PIPELINES,
  PIPELINE_URL,
  setup,
  newWorld,
  withOptions,
} from './world'

// What a Link shows: the kit's text leads with its href.
type Found = { text: string; props: Record<string, unknown> }
const shown = (link: Found | undefined) => link?.text.replace(String(link.props.href), '')

// The tracker's own words for a merge request.
const MR_WORDS = {
  github: { title: 'Pull requests', noun: 'pull requests', sigil: '#' },
  gitlab: { title: 'Merge requests', noun: 'merge requests', sigil: '!' },
}

for (const tracker of TRACKERS)
  test(`${tracker}: the tabs count the open issues and the open ${MR_WORDS[tracker].noun}; the header names the project`, async ($, on) => {
    const world = newWorld(tracker)
    world.mergeRequests = [...MERGE_REQUESTS, ...history('merged', 3, 100)]
    await setup($, on, world)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: exactly('my-project') })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /Issues ·/ })).toBeUndefined()
      expect((await ui.find({ type: 'Text', text: exactly(' Issues 3 ') }))?.props.inverse).toBe(true)
      expect((await ui.find({ type: 'Text', text: exactly(`${MR_WORDS[tracker].title} 3`) }))?.props.dimColor).toBe(
        true,
      )
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: a refresh makes one list call for the open ${MR_WORDS[tracker].noun}`, async ($, on) => {
    const world = newWorld(tracker)
    await setup($, on, world)
    expect(world.calls).toHaveLength(REFRESH_CALLS[tracker])
    expect(world.mergeRequestCalls).toEqual([
      tracker === 'github'
        ? [
            'gh',
            'pr',
            'list',
            '--state',
            'open',
            '--limit',
            '100',
            '--json',
            'number,title,url,isDraft,mergeable,headRefName,headRefOid,author,updatedAt,closingIssuesReferences',
          ]
        : ['glab', 'api', 'projects/:id/merge_requests?state=opened&per_page=100'],
    ])
  })

for (const tracker of TRACKERS)
  test(`${tracker}: each ${MR_WORDS[tracker].noun.slice(0, -1)} row links ↗, number and title to its page, with badges, branch, author, age and linked issue`, async ($, on) => {
    await setup($, on, newWorld(tracker))
    const { sigil } = MR_WORDS[tracker]
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:mergeRequests' })
      expect((await ui.find({ type: 'Text', text: exactly(' open ') }))?.props.inverse).toBe(true)
      const links = await ui.findAll({ type: 'Link' })
      expect(links.map(one => [shown(one), one.props.href])).toEqual([
        [`↗ ${sigil}12 Handle the empty config file`, MR_URL[tracker](12)],
        [`↗ ${sigil}13 Draft: rework the export`, MR_URL[tracker](13)],
        [`↗ ${sigil}14 Rename the settings command`, MR_URL[tracker](14)],
      ])
      expect(await ui.findAll({ type: 'Text', text: exactly('[draft]') })).toHaveLength(1)
      expect(await ui.findAll({ type: 'Text', text: exactly('[conflicts]') })).toHaveLength(1)
      expect(await ui.find({ type: 'Text', text: exactly('40-empty-config') })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: exactly('@bob') })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: exactly('3h') })).toBeDefined()
      // #12 closes #40 on both; #14's branch 37-… links #37 on GitLab only; feature-x links none
      const linked = (await ui.findAll({ type: 'Text', text: /^#\d+$/ })).map(one => one.text)
      expect(linked).toEqual(tracker === 'github' ? ['#40'] : ['#40', '#37'])
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: an issue card links its open ${MR_WORDS[tracker].noun.slice(0, -1)}, and only that`, async ($, on) => {
    await setup($, on, newWorld(tracker))
    const { sigil } = MR_WORDS[tracker]
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      const links = await ui.findAll({ type: 'Link' })
      expect(links.map(one => [shown(one), one.props.href])).toEqual(
        tracker === 'github'
          ? [[`↗ ${sigil}12`, MR_URL[tracker](12)]]
          : [
              [`↗ ${sigil}12`, MR_URL[tracker](12)],
              [`↗ ${sigil}14`, MR_URL[tracker](14)],
            ],
      )
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: merged loads 20 at a time on demand; Show more appends, then goes; open makes no call`, async ($, on) => {
    const world = newWorld(tracker)
    world.mergeRequests = [...MERGE_REQUESTS, ...history('merged', 45, 100), ...history('closed', 2, 200)]
    const { clock } = await setup($, on, world)
    const { sigil } = MR_WORDS[tracker]
    for (const surface of SURFACES) {
      world.mergeRequestCalls = []
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:mergeRequests' })
      expect(world.mergeRequestCalls).toHaveLength(0)

      await ui.press({ key: 'mr:merged' })
      await clock.settle()
      expect(world.mergeRequestCalls).toHaveLength(1)
      let links = await ui.findAll({ type: 'Link' })
      expect(links).toHaveLength(20)
      expect(shown(links[0])).toBe(`↗ ${sigil}100 merged change 100`)
      expect(await ui.find({ type: 'Button', key: 'more' })).toBeDefined()

      await ui.press({ key: 'more' })
      await clock.settle()
      links = await ui.findAll({ type: 'Link' })
      expect(links).toHaveLength(40)
      expect(shown(links[20])).toBe(`↗ ${sigil}120 merged change 120`)

      await ui.press({ key: 'more' })
      await clock.settle()
      links = await ui.findAll({ type: 'Link' })
      expect(links.map(one => shown(one)?.split(' ')[1])).toEqual(
        history('merged', 45, 100).map(one => `${sigil}${one.number}`),
      )
      expect(await ui.find({ type: 'Button', key: 'more' })).toBeUndefined()
      expect(world.mergeRequestCalls).toHaveLength(3)

      // closed without merge only
      await ui.press({ key: 'mr:closed' })
      await clock.settle()
      links = await ui.findAll({ type: 'Link' })
      expect(links.map(one => shown(one)?.split(' ')[1])).toEqual([`${sigil}200`, `${sigil}201`])
      expect(await ui.find({ type: 'Button', key: 'more' })).toBeUndefined()

      const before = world.mergeRequestCalls.length
      await ui.press({ key: 'mr:open' })
      await clock.settle()
      expect(world.mergeRequestCalls).toHaveLength(before)
      expect(await ui.findAll({ type: 'Link' })).toHaveLength(3)
      await ui.press({ key: 'tab:issues' })
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: each filter says when it has no ${MR_WORDS[tracker].noun}`, async ($, on) => {
    const world = newWorld(tracker)
    world.mergeRequests = []
    const { clock } = await setup($, on, world)
    const { noun, title } = MR_WORDS[tracker]
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:mergeRequests' })
      expect(await ui.find({ type: 'Text', text: exactly(` ${title} 0 `) })).toBeDefined()
      for (const filter of ['merged', 'closed', 'open']) {
        await ui.press({ key: `mr:${filter}` })
        await clock.settle()
        expect(await ui.find({ type: 'Text', text: exactly(`No ${filter} ${noun}.`) }), filter).toBeDefined()
      }
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: a failing ${MR_WORDS[tracker].noun} call leaves the Issues tab working and marks its own tab with !`, async ($, on) => {
    const world = newWorld(tracker)
    world.mergeRequestsFailure = 'HTTP 403: Resource not accessible by integration'
    await setup($, on, world)
    const { title } = MR_WORDS[tracker]
    const message = `${tracker === 'github' ? 'GitHub' : 'GitLab'} API error: HTTP 403: Resource not accessible by integration`
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: exactly(' Issues 3 ') })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: exactly(`${title} !`) })).toBeDefined()
      expect(await leaf(ui, '#40')).toBeDefined()
      expect(await ui.find({ type: 'Text', text: message })).toBeUndefined()
      // no linked merge request on the cards
      expect(await ui.findAll({ type: 'Link' })).toHaveLength(0)
      await ui.press({ key: 'tab:mergeRequests' })
      expect(await ui.find({ type: 'Text', text: message })).toBeDefined()
      await ui.press({ key: 'tab:issues' })
      await ui.unmount()
      const band = await $.ui.mount({ ...BAND, surface })
      expect(await band.find({ type: 'Text', text: exactly('3 open') })).toBeDefined()
      await band.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: a failing issues call leaves the ${MR_WORDS[tracker].noun} tab working and marks Issues with !`, async ($, on) => {
    const world = newWorld(tracker)
    world.issuesFailure = 'HTTP 502: Bad Gateway'
    await setup($, on, world)
    const message = `${tracker === 'github' ? 'GitHub' : 'GitLab'} API error: HTTP 502: Bad Gateway`
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: exactly(' Issues ! ') })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: message })).toBeDefined()
      await ui.press({ key: 'tab:mergeRequests' })
      expect(await ui.find({ type: 'Text', text: message })).toBeUndefined()
      expect(await ui.findAll({ type: 'Link' })).toHaveLength(3)
      await ui.press({ key: 'tab:issues' })
      await ui.unmount()
      const band = await $.ui.mount({ ...BAND, surface })
      expect(await band.find({ type: 'Text', text: message })).toBeDefined()
      await band.unmount()
    }
  })

test('the selected tab survives a refresh', async ($, on) => {
  const world = newWorld()
  const { clock } = await setup($, on, world)
  const picker = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await picker.press({ key: 'tab:mergeRequests' })
  await picker.unmount()
  await $.tool.call({ tool: 'Bash', command: 'glab mr create --fill' })
  await clock.settle()
  expect(world.issueCalls).toBe(2)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: exactly(' Merge requests 3 ') }))?.props.inverse).toBe(true)
    expect(await ui.findAll({ type: 'Link' })).toHaveLength(3)
    await ui.unmount()
  }
})

test('git push refreshes, and its row names git as the command detected', async ($, on) => {
  const world = newWorld('github')
  const { clock, toolIds } = await setup($, on, world)
  await $.tool.call({ tool: 'Bash', command: 'git push -u origin 40-empty-config' })
  await clock.settle()
  expect(world.issueCalls).toBe(2)
  for (const surface of SURFACES) {
    const row = await $.ui.mount({
      plugin: 'issues',
      surface,
      component: 'ToolUse',
      requestId: toolIds[0]!,
      props: {
        tool_use_id: toolIds[0]!,
        tool: 'Bash',
        input: { command: 'git push -u origin 40-empty-config' },
        isRunning: false,
        isErrored: false,
        isInterrupted: false,
      },
    })
    expect(await row.find({ type: 'Text', text: '⎿ issues: pane refreshed (git command detected)' })).toBeDefined()
    await row.unmount()
  }
})

test('a tracker change drops the loaded pages and goes back to open, never loading forever', async ($, on) => {
  const world = newWorld('gitlab')
  world.mergeRequests = [...MERGE_REQUESTS, ...history('merged', 2, 100)]
  const { clock } = await setup($, on, world)
  const picker = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await picker.press({ key: 'tab:mergeRequests' })
  await picker.press({ key: 'mr:merged' })
  await clock.settle()
  await picker.unmount()
  world.pluginConfigs = withOptions({ tracker: 'github' })
  world.remote = REMOTE.github
  await $.tool.call({ tool: 'Bash', command: 'glab issue list' })
  await clock.settle()
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: exactly(' open ') }))?.props.inverse).toBe(true)
    expect(await ui.find({ type: 'Text', text: /Loading/ })).toBeUndefined()
    expect(await ui.findAll({ type: 'Link' })).toHaveLength(3)
    await ui.unmount()
  }
})

// The tracker's own words for a pipeline.
const PIPELINE_WORDS = {
  github: { title: 'Actions', noun: 'action runs', sigil: '' },
  gitlab: { title: 'Pipelines', noun: 'pipelines', sigil: '#' },
}
const PIPELINE_ARGV = {
  github: [
    'gh',
    'run',
    'list',
    '--limit',
    '20',
    '--json',
    'databaseId,status,conclusion,headBranch,url,workflowName,displayTitle,createdAt,updatedAt',
  ],
  gitlab: ['glab', 'api', 'projects/:id/pipelines?order_by=id&sort=desc&per_page=20'],
}
// A pipeline row's state: icon and normalized word, one Text.
const STATE_TEXT = /^[◐○✓✗⊘»] [a-z]+$/
// A row's dimmed tracker word: lowercase letters and underscores only, unlike every other dimmed text of the tab.
const trackerWords = async (ui: Mounted) =>
  (await ui.findAll({ type: 'Text', text: /^[a-z_]+$/ }))
    .filter(one => one.props.dimColor === true)
    .map(one => (one as Found).text)

for (const tracker of TRACKERS)
  test(`${tracker}: the third tab reads ${PIPELINE_WORDS[tracker].title}, counting only the running and waiting`, async ($, on) => {
    const world = newWorld(tracker)
    const { clock } = await setup($, on, world)
    const { title } = PIPELINE_WORDS[tracker]
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect((await ui.find({ type: 'Text', text: exactly(`${title} ● 2`) }))?.props.dimColor).toBe(true)
      await ui.press({ key: 'tab:pipelines' })
      expect((await ui.find({ type: 'Text', text: exactly(` ${title} ● 2 `) }))?.props.inverse).toBe(true)
      await ui.press({ key: 'tab:issues' })
      await ui.unmount()
    }
    // none running or waiting: the word alone
    world.pipelines = PIPELINES.filter(one => one.gitlab === 'success' || one.gitlab === 'failed')
    await $.tool.call({ tool: 'Bash', command: `${CLI[tracker]} issue list` })
    await clock.settle()
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: exactly(title) })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: new RegExp(`^${title} ●`) })).toBeUndefined()
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: a refresh makes one list call for the latest ${PIPELINE_WORDS[tracker].noun}, of every branch`, async ($, on) => {
    const world = newWorld(tracker)
    await setup($, on, world)
    expect(world.calls).toHaveLength(REFRESH_CALLS[tracker])
    expect(world.pipelineCalls).toEqual([PIPELINE_ARGV[tracker]])
  })

for (const tracker of TRACKERS)
  test(`${tracker}: the tab lists at most 20 ${PIPELINE_WORDS[tracker].noun}, newest first`, async ($, on) => {
    const world = newWorld(tracker)
    world.pipelines = Array.from({ length: 25 }, (_, i) =>
      pipeline(1000 - i, 'main', 'success', ['completed', 'success'], (i + 1) * HOUR),
    )
    await setup($, on, world)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:pipelines' })
      const links = await ui.findAll({ type: 'Link' })
      expect(links.map(one => shown(one))).toEqual(
        world.pipelines.slice(0, 20).map(one => `↗ ${PIPELINE_WORDS[tracker].sigil}${one.id}`),
      )
      await ui.press({ key: 'tab:issues' })
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: each ${PIPELINE_WORDS[tracker].noun.slice(0, -1)} row links ↗ and its id to its page, its branch to an open merge request, with state and age`, async ($, on) => {
    await setup($, on, newWorld(tracker))
    const { sigil } = PIPELINE_WORDS[tracker]
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:pipelines' })
      const links = await ui.findAll({ type: 'Link' })
      expect(links.map(one => [shown(one), one.props.href])).toEqual([
        [`↗ ${sigil}901`, PIPELINE_URL[tracker](901)],
        ['40-empty-config', MR_URL[tracker](12)],
        [`↗ ${sigil}900`, PIPELINE_URL[tracker](900)],
        [`↗ ${sigil}899`, PIPELINE_URL[tracker](899)],
        [`↗ ${sigil}898`, PIPELINE_URL[tracker](898)],
      ])
      // a branch with no open merge request is plain text
      expect(await ui.find({ type: 'Text', text: exactly('feature-y') })).toBeDefined()
      expect((await ui.findAll({ type: 'Text', text: STATE_TEXT })).map(one => one.text)).toEqual([
        '◐ running',
        '✓ passed',
        '○ waiting',
        '✗ failed',
      ])
      expect(await ui.find({ type: 'Text', text: exactly('1h') })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: exactly('1d') })).toBeDefined()
      // GitHub's list names the workflow and the commit; GitLab's has neither
      expect(await ui.findAll({ type: 'Text', text: exactly('CI') })).toHaveLength(tracker === 'github' ? 4 : 0)
      expect(await ui.find({ type: 'Text', text: exactly('Commit on main') })).toEqual(
        tracker === 'github' ? expect.anything() : undefined,
      )
      await ui.press({ key: 'tab:issues' })
      await ui.unmount()
    }
  })

test('the six states each have their own icon and color', async ($, on) => {
  const world = newWorld('gitlab')
  world.pipelines = ['running', 'pending', 'success', 'failed', 'canceled', 'skipped'].map((status, i) =>
    pipeline(500 - i, 'main', status, ['completed', 'success'], HOUR),
  )
  await setup($, on, world)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'tab:pipelines' })
    const states = await ui.findAll({ type: 'Text', text: STATE_TEXT })
    expect(states.map(one => one.text)).toEqual([
      '◐ running',
      '○ waiting',
      '✓ passed',
      '✗ failed',
      '⊘ canceled',
      '» skipped',
    ])
    expect(new Set(states.map(one => one.props.color)).size).toBeGreaterThanOrEqual(5)
    await ui.press({ key: 'tab:issues' })
    await ui.unmount()
  }
})

// Each tracker state, its normalized state, and the tracker's word shown beside it when it says more.
const STATE_MAP = {
  gitlab: [
    ['running', 'running', null],
    ['preparing', 'running', 'preparing'],
    ['created', 'waiting', 'created'],
    ['waiting_for_resource', 'waiting', 'waiting_for_resource'],
    ['pending', 'waiting', 'pending'],
    ['manual', 'waiting', 'manual'],
    ['scheduled', 'waiting', 'scheduled'],
    ['success', 'passed', null],
    ['failed', 'failed', null],
    ['canceled', 'canceled', null],
    ['skipped', 'skipped', null],
    ['something_new', 'waiting', 'something_new'],
  ],
  github: [
    ['in_progress', 'running', null],
    ['queued', 'waiting', 'queued'],
    ['waiting', 'waiting', null],
    ['pending', 'waiting', 'pending'],
    ['requested', 'waiting', 'requested'],
    ['success', 'passed', null],
    ['failure', 'failed', null],
    ['timed_out', 'failed', 'timed_out'],
    ['startup_failure', 'failed', 'startup_failure'],
    ['action_required', 'failed', 'action_required'],
    ['cancelled', 'canceled', null],
    ['skipped', 'skipped', null],
    ['neutral', 'skipped', 'neutral'],
    ['stale', 'skipped', 'stale'],
    ['something_new', 'waiting', 'something_new'],
  ],
} as const
// GitHub's in-flight states are statuses; its finished ones are conclusions of a completed run.
const GITHUB_STATUSES = ['in_progress', 'queued', 'waiting', 'pending', 'requested']

for (const tracker of TRACKERS)
  test(`${tracker}: every tracker state maps to its normalized state; an unknown one shows as waiting with its word`, async ($, on) => {
    const world = newWorld(tracker)
    world.pipelines = STATE_MAP[tracker].map(([raw], i) =>
      pipeline(700 - i, 'main', raw, GITHUB_STATUSES.includes(raw) ? [raw, ''] : ['completed', raw], HOUR),
    )
    await setup($, on, world)
    const icon = { running: '◐', waiting: '○', passed: '✓', failed: '✗', canceled: '⊘', skipped: '»' }
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:pipelines' })
      expect((await ui.findAll({ type: 'Text', text: STATE_TEXT })).map(one => one.text)).toEqual(
        STATE_MAP[tracker].map(([, state]) => `${icon[state]} ${state}`),
      )
      expect(await trackerWords(ui)).toEqual(STATE_MAP[tracker].flatMap(([, , word]) => (word === null ? [] : [word])))
      await ui.press({ key: 'tab:issues' })
      await ui.unmount()
    }
  })

test('github: an unknown status of a run not completed shows as waiting with its word', async ($, on) => {
  const world = newWorld('github')
  world.pipelines = [pipeline(600, 'main', 'running', ['brand_new', ''], HOUR)]
  await setup($, on, world)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'tab:pipelines' })
    expect((await ui.findAll({ type: 'Text', text: STATE_TEXT })).map(one => one.text)).toEqual(['○ waiting'])
    expect(await trackerWords(ui)).toEqual(['brand_new'])
    await ui.press({ key: 'tab:issues' })
    await ui.unmount()
  }
})

for (const tracker of TRACKERS)
  test(`${tracker}: the tab says when there are no ${PIPELINE_WORDS[tracker].noun}`, async ($, on) => {
    const world = newWorld(tracker)
    world.pipelines = []
    await setup($, on, world)
    const { noun } = PIPELINE_WORDS[tracker]
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:pipelines' })
      expect(await ui.find({ type: 'Text', text: exactly(`No ${noun}.`) })).toBeDefined()
      await ui.press({ key: 'tab:issues' })
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: a failing ${PIPELINE_WORDS[tracker].noun} call leaves issues and ${MR_WORDS[tracker].noun} working and marks its own tab with !`, async ($, on) => {
    const world = newWorld(tracker)
    world.pipelinesFailure = 'HTTP 403: Resource not accessible by integration'
    await setup($, on, world)
    const { title } = PIPELINE_WORDS[tracker]
    const message = `${tracker === 'github' ? 'GitHub' : 'GitLab'} API error: HTTP 403: Resource not accessible by integration`
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: exactly(' Issues 3 ') })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: exactly(`${MR_WORDS[tracker].title} 3`) })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: exactly(`${title} !`) })).toBeDefined()
      expect(await leaf(ui, '#40')).toBeDefined()
      expect(await ui.find({ type: 'Text', text: message })).toBeUndefined()
      await ui.press({ key: 'tab:mergeRequests' })
      expect(await ui.findAll({ type: 'Link' })).toHaveLength(3)
      await ui.press({ key: 'tab:pipelines' })
      expect(await ui.find({ type: 'Text', text: message })).toBeDefined()
      await ui.press({ key: 'tab:issues' })
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: the agent's ${CLI[tracker]} CI command refreshes the ${PIPELINE_WORDS[tracker].noun}`, async ($, on) => {
    const world = newWorld(tracker)
    const { clock } = await setup($, on, world)
    world.pipelines = [pipeline(902, 'main', 'running', ['in_progress', ''], 0), ...PIPELINES]
    await $.tool.call({ tool: 'Bash', command: tracker === 'github' ? 'gh run list' : 'glab ci status' })
    await clock.settle()
    expect(world.pipelineCalls).toHaveLength(2)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: exactly(`${PIPELINE_WORDS[tracker].title} ● 3`) })).toBeDefined()
      await ui.unmount()
    }
  })
