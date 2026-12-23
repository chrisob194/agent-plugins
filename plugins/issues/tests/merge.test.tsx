import { expect, test } from 'claude-code/testing'

import { DAY, SURFACES, TRACKERS, type Mounted, MR_WORDS, PANE, history, issue, mr, newWorld, setup } from './world'

// The state icons on the cards, in their order.
const icons = async (ui: Mounted) =>
  (await ui.findAll({ type: 'Text', text: /^[◐○✓✗⊘»]$/ })).map(one => (one as unknown as { text: string }).text)

const CI = [
  { github: 'SUCCESS', gitlab: 'SUCCESS', icon: '✓' },
  { github: 'FAILURE', gitlab: 'FAILED', icon: '✗' },
  { github: 'ERROR', gitlab: 'FAILED', icon: '✗' },
  { github: 'PENDING', gitlab: 'RUNNING', icon: '◐' },
  { github: 'EXPECTED', gitlab: 'PREPARING', icon: '◐' },
]

for (const tracker of TRACKERS)
  test(`${tracker}: an open card shows one icon for the CI of its head commit, and none without CI`, async ($, on) => {
    const world = newWorld(tracker)
    world.mergeRequests = [...CI.map((ci, i) => mr(20 + i, `Change ${i}`, `topic-${i}`, { ci })), mr(30, 'No CI', 'x')]
    await setup($, on, world)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:mergeRequests' })
      expect(await icons(ui)).toEqual(CI.map(ci => ci.icon))
      expect(await ui.findAll({ type: 'Link' })).toHaveLength(CI.length + 1)
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: merged and closed cards show no CI icon`, async ($, on) => {
    const world = newWorld(tracker)
    world.mergeRequests = [...history('merged', 1, 100), ...history('closed', 1, 200)].map(one => ({
      ...one,
      ci: CI[0]!,
    }))
    const { clock } = await setup($, on, world)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:mergeRequests' })
      for (const filter of ['merged', 'closed']) {
        await ui.press({ key: `mr:${filter}` })
        await clock.settle()
        expect(await ui.findAll({ type: 'Link' })).toHaveLength(1)
        expect(await icons(ui)).toEqual([])
      }
      await ui.press({ key: 'mr:open' })
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: when the CI call fails the list still shows, with no icon and no error`, async ($, on) => {
    const world = newWorld(tracker)
    world.mergeRequests = [mr(20, 'Change', 'topic', { ci: CI[0]! })]
    world.ciFailure = 'HTTP 502: Bad Gateway'
    await setup($, on, world)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:mergeRequests' })
      expect(await ui.findAll({ type: 'Link' })).toHaveLength(1)
      expect(await icons(ui)).toEqual([])
      expect(await ui.find({ type: 'Text', text: /502| !\s*$/ })).toBeUndefined()
      await ui.unmount()
    }
  })

const MERGEABLE = { github: 'CLEAN', gitlab: 'MERGEABLE' }
type Buttons = { findAll: (query: { type: 'Button' }) => Promise<{ key: string | undefined }[]> }
const mergeButtons = async (ui: Buttons) =>
  (await ui.findAll({ type: 'Button' })).map(one => one.key).filter(key => key?.startsWith('merge:'))

const MERGE_STATES = {
  github: {
    yes: ['CLEAN', 'HAS_HOOKS', 'UNSTABLE'],
    no: ['BEHIND', 'BLOCKED', 'DIRTY', 'DRAFT', 'UNKNOWN', 'ADDED_LATER'],
  },
  gitlab: {
    yes: ['MERGEABLE'],
    no: ['CONFLICT', 'DRAFT_STATUS', 'NEED_REBASE', 'NOT_APPROVED', 'CI_MUST_PASS', 'UNCHECKED', 'ADDED_LATER'],
  },
}
for (const tracker of TRACKERS)
  test(`${tracker}: only the states that can be merged now show a Merge button`, async ($, on) => {
    const world = newWorld(tracker)
    const { yes, no } = MERGE_STATES[tracker]
    world.mergeRequests = [...yes, ...no].map((state, i) =>
      mr(20 + i, state, `topic-${i}`, { mergeState: { github: state, gitlab: state } }),
    )
    await setup($, on, world)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:mergeRequests' })
      expect(await mergeButtons(ui)).toEqual(yes.map((_, i) => `merge:${20 + i}`))
      await ui.unmount()
    }
  })

for (const [tracker, permission, isShown] of [
  ['github', { github: 'ADMIN', gitlab: false }, true],
  ['github', { github: 'MAINTAIN', gitlab: false }, true],
  ['github', { github: 'WRITE', gitlab: false }, true],
  ['github', { github: 'TRIAGE', gitlab: true }, false],
  ['github', { github: 'READ', gitlab: true }, false],
  ['github', { github: 'ADDED_LATER', gitlab: true }, false],
  ['gitlab', { github: 'READ', gitlab: true }, true],
  ['gitlab', { github: 'ADMIN', gitlab: false }, false],
] as const)
  test(`${tracker}: a user with permission ${permission[tracker]} gets ${isShown ? 'the' : 'no'} Merge button`, async ($, on) => {
    const world = newWorld(tracker)
    world.permission = permission
    world.mergeRequests = [mr(20, 'Change', 'topic', { mergeState: MERGEABLE })]
    await setup($, on, world)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:mergeRequests' })
      expect(await mergeButtons(ui)).toEqual(isShown ? ['merge:20'] : [])
      await ui.unmount()
    }
  })

test('github: a draft gets no Merge button, whatever its merge state', async ($, on) => {
  const world = newWorld('github')
  world.mergeRequests = [mr(20, 'Change', 'topic', { draft: true, mergeState: MERGEABLE })]
  await setup($, on, world)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'tab:mergeRequests' })
    expect(await mergeButtons(ui)).toEqual([])
    await ui.unmount()
  }
})

for (const tracker of TRACKERS)
  test(`${tracker}: merged and closed cards get no Merge button`, async ($, on) => {
    const world = newWorld(tracker)
    world.mergeRequests = [...history('merged', 1, 100), ...history('closed', 1, 200)].map(one => ({
      ...one,
      mergeState: MERGEABLE,
    }))
    const { clock } = await setup($, on, world)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:mergeRequests' })
      for (const filter of ['merged', 'closed']) {
        await ui.press({ key: `mr:${filter}` })
        await clock.settle()
        expect(await ui.findAll({ type: 'Link' })).toHaveLength(1)
        expect(await mergeButtons(ui)).toEqual([])
      }
      await ui.press({ key: 'mr:open' })
      await ui.unmount()
    }
  })

test('github: when one of the CI and merge state calls fails, the other still counts', async ($, on) => {
  const world = newWorld('github')
  world.mergeRequests = [mr(20, 'Change', 'topic', { ci: CI[0]!, mergeState: MERGEABLE })]
  world.mergeStateFailure = 'HTTP 502: Bad Gateway'
  const { clock } = await setup($, on, world)
  const shows = async (expected: { icons: string[]; buttons: string[] }) => {
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:mergeRequests' })
      expect({ icons: await icons(ui), buttons: await mergeButtons(ui) }).toEqual(expected)
      expect(await ui.find({ type: 'Text', text: /502| !\s*$/ })).toBeUndefined()
      await ui.unmount()
    }
  }
  await shows({ icons: ['✓'], buttons: [] })
  world.mergeStateFailure = undefined
  world.ciFailure = 'HTTP 502: Bad Gateway'
  await $.tool.call({ tool: 'Bash', command: 'git push' })
  await clock.settle()
  await shows({ icons: [], buttons: ['merge:20'] })
})

for (const tracker of TRACKERS)
  test(`${tracker}: the confirm row warns unless the CI passed or there is none; Cancel merges nothing`, async ($, on) => {
    const world = newWorld(tracker)
    const cases = [
      [CI[0]!, []],
      [CI[1]!, ['CI failed']],
      [CI[3]!, ['CI still running']],
      [null, []],
    ] as const
    world.mergeRequests = cases.map(([ci], i) => mr(20 + i, 'Change', `topic-${i}`, { ci, mergeState: MERGEABLE }))
    await setup($, on, world)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:mergeRequests' })
      for (const [i, [, warnings]] of cases.entries()) {
        const number = 20 + i
        await ui.press({ key: `merge:${number}` })
        expect(await ui.find({ type: 'Button', key: `run:mr:${number}` })).toBeDefined()
        const said = (await ui.findAll({ type: 'Text', text: /^CI / })) as unknown as { text: string }[]
        expect(said.map(one => one.text)).toEqual([...warnings])
        expect(await ui.findAll({ type: 'Select' })).toHaveLength(0)
        await ui.press({ key: `cancel:mr:${number}` })
        expect(await ui.find({ type: 'Button', key: `run:mr:${number}` })).toBeUndefined()
      }
      await ui.unmount()
    }
    expect(world.merges).toEqual([])
  })

const MERGE_ARGV = {
  github: [
    'gh',
    'api',
    'repos/{owner}/{repo}/pulls/20/merge',
    '-X',
    'PUT',
    '-f',
    'sha=sha-20',
    '-f',
    'merge_method=squash',
  ],
  gitlab: ['glab', 'api', 'projects/:id/merge_requests/20/merge', '-X', 'PUT', '-f', 'sha=sha-20'],
}
for (const tracker of TRACKERS)
  for (const status of ['idle', 'busy'] as const)
    test(`${tracker}: with Claude ${status}, confirm merges once at the head commit, says so and refreshes`, async ($, on) => {
      const world = newWorld(tracker)
      world.status = status
      const { clock, runs, toasts } = await setup($, on, world)
      for (const surface of SURFACES) {
        world.mergeRequests = [mr(20, 'Change', 'topic', { mergeState: MERGEABLE })]
        await $.tool.call({ tool: 'Bash', command: 'git push' })
        await clock.settle()
        world.merges = []
        world.log = []
        toasts.length = 0
        const ui = await $.ui.mount({ ...PANE, surface })
        await ui.press({ key: 'tab:mergeRequests' })
        await ui.press({ key: 'merge:20' })
        await ui.press({ key: 'run:mr:20' })
        await clock.settle()
        expect(world.merges).toEqual([MERGE_ARGV[tracker]])
        expect(toasts).toEqual([`Merged ${MR_WORDS[tracker].sigil}20 Change`])
        expect(await ui.findAll({ type: 'Link' })).toHaveLength(0)
        // the refresh rereads the branch, and nothing changes the clone or the session
        expect(world.log.filter(one => !/^git (?:rev-parse|status|rev-list) /.test(one))).toEqual(['merge'])
        await ui.unmount()
      }
      expect(runs).toEqual([])
    })

for (const tracker of TRACKERS)
  test(`${tracker}: a refused merge shows the tracker's reason and refreshes`, async ($, on) => {
    const world = newWorld(tracker)
    world.mergeRequests = [mr(20, 'Change', 'topic', { mergeState: MERGEABLE })]
    world.mergeRefusal = 'Head branch was modified. Review and try the merge again. (HTTP 409)'
    const { clock, toasts } = await setup($, on, world)
    for (const surface of SURFACES) {
      toasts.length = 0
      const before = world.issueCalls
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:mergeRequests' })
      await ui.press({ key: 'merge:20' })
      await ui.press({ key: 'run:mr:20' })
      await clock.settle()
      expect(toasts).toHaveLength(1)
      expect(toasts[0]).toStartWith(`Merge of ${MR_WORDS[tracker].sigil}20 failed: `)
      expect(toasts[0]).toContain(world.mergeRefusal)
      expect(world.issueCalls).toBe(before + 1)
      await ui.unmount()
    }
  })

test('a second confirm while the merge is under way sends no second one', async ($, on) => {
  const world = newWorld('gitlab')
  world.mergeRequests = [mr(20, 'Change', 'topic', { mergeState: MERGEABLE })]
  world.mergeRefusal = 'HTTP 405'
  const { clock, toasts } = await setup($, on, world)
  for (const surface of SURFACES) {
    world.merges = []
    toasts.length = 0
    let release = () => {}
    world.mergeHold = new Promise(resolve => {
      release = resolve
    })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'tab:mergeRequests' })
    await ui.press({ key: 'merge:20' })
    const first = ui.press({ key: 'run:mr:20' })
    await clock.settle()
    await ui.press({ key: 'merge:20' })
    await ui.press({ key: 'run:mr:20' })
    expect(toasts).toEqual(['!20 is already being merged.'])
    release()
    await first
    await clock.settle()
    expect(world.merges).toHaveLength(1)
    await ui.unmount()
  }
})

test('gitlab: the confirm rows of issue 5 and merge request 5 are apart', async ($, on) => {
  const world = newWorld('gitlab')
  world.issues = [issue(5, 'Issue', ['needs-triage'], DAY)]
  world.mergeRequests = [mr(5, 'Change', 'topic', { mergeState: MERGEABLE })]
  await setup($, on, world)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'tab:mergeRequests' })
    await ui.press({ key: 'merge:5' })
    await ui.press({ key: 'tab:issues' })
    expect(await ui.find({ type: 'Button', key: 'action:5' })).toBeDefined()
    expect(await ui.find({ type: 'Button', key: 'run:5' })).toBeUndefined()
    await ui.press({ key: 'action:5' })
    expect(await ui.find({ type: 'Button', key: 'run:5' })).toBeDefined()
    await ui.press({ key: 'tab:mergeRequests' })
    expect(await ui.find({ type: 'Button', key: 'run:mr:5' })).toBeUndefined()
    expect(await mergeButtons(ui)).toEqual(['merge:5'])
    await ui.press({ key: 'tab:issues' })
    await ui.press({ key: 'cancel:5' })
    await ui.unmount()
  }
})

for (const tracker of TRACKERS)
  test(`${tracker}: a CI and merge state of another head commit than the listed one are left out`, async ($, on) => {
    const world = newWorld(tracker)
    world.mergeRequests = [mr(20, 'Change', 'topic', { ci: CI[0]!, mergeState: MERGEABLE, movedTo: 'sha-new' })]
    await setup($, on, world)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:mergeRequests' })
      expect(await ui.findAll({ type: 'Link' })).toHaveLength(1)
      expect({ icons: await icons(ui), buttons: await mergeButtons(ui) }).toEqual({ icons: [], buttons: [] })
      await ui.unmount()
    }
  })

test('gitlab: a merge refused with 401 names the missing permission, not a missing login', async ($, on) => {
  const world = newWorld('gitlab')
  world.mergeRequests = [mr(20, 'Change', 'topic', { mergeState: MERGEABLE })]
  world.mergeRefusal = 'glab: 401 Unauthorized (HTTP 401)'
  const { clock, toasts } = await setup($, on, world)
  for (const surface of SURFACES) {
    toasts.length = 0
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'tab:mergeRequests' })
    await ui.press({ key: 'merge:20' })
    await ui.press({ key: 'run:mr:20' })
    await clock.settle()
    expect(toasts).toEqual(['Merge of !20 failed: GitLab API error: 401 Unauthorized, you may not merge it.'])
    await ui.unmount()
  }
})
