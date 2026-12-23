import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import {
  SURFACES,
  TRACKERS,
  onBranch,
  exactly,
  PANE,
  MERGE_REQUESTS,
  history,
  type Git,
  type World,
  setup,
  newWorld,
  withOptions,
  fetches,
  startOver,
  picker,
  toolbarOf,
} from './world'

// The toolbar (#35).

// The person's Tab or click moving the pane's focus ring onto an element, or onto one of the engine's own stops.
const focusOn = ($: Parameters<TestBody>[0], element?: string) =>
  $.ui.focus({ component: 'Pane', requestId: 'issues', plugin: 'issues', element, origin: { kind: 'person' } })
const switches = (world: World) => world.gitCalls.filter(args => args[0] === 'switch')

test('the toolbar shows Refresh, Pull and New issue on the default branch, Switch too on another', async ($, on) => {
  const world = newWorld()
  const kit = await setup($, on, world)
  const icons = { terminal: ['\uf021', '\uf015', '\uf019', '\uf067'], desktop: ['↻', '⌂', '⇣', '+'] }
  for (const surface of SURFACES) {
    const [refresh, home, pull, plus] = icons[surface].map(icon => ` ${icon} `)
    await startOver($, kit, world, {})
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await toolbarOf(ui)).toEqual([
      ['toolbar:refresh', refresh],
      ['toolbar:pull', pull],
      ['toolbar:new-issue', plus],
    ])
    await startOver($, kit, world, { branch: 'feat/x' })
    expect(await toolbarOf(ui)).toEqual([
      ['toolbar:refresh', refresh],
      ['toolbar:switch', home],
      ['toolbar:pull', pull],
      ['toolbar:new-issue', plus],
    ])
    expect(await ui.find({ type: 'Text', text: /^Pull main$/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('without a pointer the buttons show their tooltip as the label', async ($, on) => {
  const world = newWorld()
  world.git.branch = 'feat/x'
  await setup($, on, world)
  const ui = await $.ui.mount({ ...PANE, surface: 'mobile' })
  expect((await toolbarOf(ui)).map(([, label]) => label)).toEqual([
    'Refresh',
    'Switch to main',
    'Pull main',
    'New issue',
  ])
  await ui.unmount()
})

test('each button has a hidden tooltip out of the flow; the keyboard focus shows one, while the pane holds the keyboard', async ($, on) => {
  const world = newWorld()
  world.git.branch = 'feat/x'
  await setup($, on, world)
  const hidden = [
    ['Refresh', 'none'],
    ['Switch to main', 'none'],
    ['Pull main', 'none'],
    ['New issue', 'none'],
  ]
  for (const surface of SURFACES) {
    // the tooltips drawn after moving the focus onto each element in turn
    const tooltips = async (isFocused: boolean, ...elements: (string | undefined)[]) => {
      const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, isFocused }, surface })
      for (const element of elements) await focusOn($, element)
      const boxes = (await ui.findAll({ type: 'Box' })).filter(one => one.props.position === 'absolute')
      await ui.unmount()
      return boxes.map(one => [one.text.trim(), one.props.display])
    }
    expect(await tooltips(true)).toEqual(hidden)
    expect(await tooltips(true, 'toolbar:switch')).toEqual([['Switch to main', undefined], ...hidden])
    expect(await tooltips(false)).toEqual(hidden)
    expect(await tooltips(true, 'tab:issues')).toEqual(hidden)
    expect(await tooltips(true, 'toolbar:pull', undefined)).toEqual(hidden)
  }
})

test('Refresh refetches the three tabs and the branch, and says it was asked for', async ($, on) => {
  const world = newWorld()
  const { clock, toasts } = await setup($, on, world)
  for (const surface of SURFACES) {
    const before = [world.issueCalls, world.mergeRequestCalls.length, world.pipelineCalls.length]
    world.git.branch = `feat/${surface}`
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'toolbar:refresh' })
    await clock.settle()
    expect([world.issueCalls, world.mergeRequestCalls.length, world.pipelineCalls.length]).toEqual(
      before.map(n => n + 1),
    )
    expect(await ui.find({ type: 'Text', text: exactly('refreshed now · on request') })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: exactly(onBranch(surface, `feat/${surface}`)) })).toBeDefined()
    expect(toasts).toEqual([])
    await ui.unmount()
  }
})

test('Refresh pressed during a refresh queues one more, whatever the presses', async ($, on) => {
  const world = newWorld()
  const { clock } = await setup($, on, world)
  for (const surface of SURFACES) {
    const before = world.issueCalls
    let release = () => {}
    world.hold = new Promise(resolve => (release = resolve))
    const ui = await $.ui.mount({ ...PANE, surface })
    const presses = [ui.press({ key: 'toolbar:refresh' })]
    await clock.settle()
    presses.push(ui.press({ key: 'toolbar:refresh' }), ui.press({ key: 'toolbar:refresh' }))
    await clock.settle()
    expect(world.issueCalls).toBe(before + 1)
    world.hold = undefined
    release()
    await Promise.all(presses)
    await clock.settle()
    expect(world.issueCalls).toBe(before + 2)
    await ui.unmount()
  }
})

test('Refresh stays on a pane that shows an error, and a failed one toasts nothing', async ($, on) => {
  const world = newWorld()
  const { clock, toasts } = await setup($, on, world)
  for (const surface of SURFACES) {
    world.failure = 'missing'
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'toolbar:refresh' })
    await clock.settle()
    expect(await ui.find({ type: 'Button', key: 'tab:issues' })).toBeUndefined()
    expect(toasts).toEqual([])
    world.failure = undefined
    await ui.press({ key: 'toolbar:refresh' })
    await clock.settle()
    expect(await ui.find({ type: 'Button', key: 'tab:issues' })).toBeDefined()
    await ui.unmount()
  }
})

for (const tracker of TRACKERS)
  test(`${tracker}: Refresh reloads the merged list from its first page only while it is on screen`, async ($, on) => {
    const world = newWorld(tracker)
    world.mergeRequests = [...MERGE_REQUESTS, ...history('merged', 45, 100)]
    const { clock } = await setup($, on, world)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:mergeRequests' })
      await ui.press({ key: 'mr:merged' })
      await ui.press({ key: 'more' })
      await clock.settle()
      expect(await ui.findAll({ type: 'Link' })).toHaveLength(40)

      world.mergeRequestCalls = []
      await ui.press({ key: 'toolbar:refresh' })
      await clock.settle()
      expect(world.mergeRequestCalls).toHaveLength(2)
      expect(await ui.findAll({ type: 'Link' })).toHaveLength(20)
      expect(await ui.find({ type: 'Text', text: / merged change 100$/ })).toBeDefined()

      await ui.press({ key: 'tab:issues' })
      world.mergeRequestCalls = []
      await ui.press({ key: 'toolbar:refresh' })
      await clock.settle()
      expect(world.mergeRequestCalls).toHaveLength(1)
      await ui.unmount()
    }
  })

test('a refresh that fails under a pressed Refresh leaves the list reload to the queued one', async ($, on) => {
  const world = newWorld()
  world.mergeRequests = [...MERGE_REQUESTS, ...history('merged', 5, 100)]
  const { clock } = await setup($, on, world)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'tab:mergeRequests' })
    await ui.press({ key: 'mr:merged' })
    await clock.settle()

    let release = () => {}
    world.projectFailsAfter = new Promise(resolve => (release = resolve))
    await $.tool.call({ tool: 'Bash', command: 'glab issue list' })
    await clock.settle()
    const pressed = ui.press({ key: 'toolbar:refresh' })
    await clock.settle()
    world.mergeRequestCalls = []
    // the refresh under way fails; the queued one finds the tracker back
    world.projectFailsAfter = undefined
    release()
    await pressed
    await clock.settle()
    expect(world.mergeRequestCalls.filter(argv => argv.join(' ').includes('merged'))).toHaveLength(1)
    await ui.unmount()
  }
})

for (const [name, git] of [
  ['a clean tree', {}],
  ['a default branch that has diverged', { ahead: 1, behind: 2 }],
  ['untracked files', { untracked: true }],
] as const)
  test(`Switch with ${name} switches without fetching or pulling`, async ($, on) => {
    const world = newWorld()
    const kit = await setup($, on, world)
    for (const surface of SURFACES) {
      await startOver($, kit, world, { branch: 'feat/x', ...git })
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'toolbar:switch' })
      await kit.clock.settle()
      expect(kit.toasts).toEqual(['Switched to main.'])
      expect(world.git.branch).toBe('main')
      expect(switches(world)).toEqual([['switch', 'main']])
      expect(world.gitCalls.filter(args => args[0] === 'fetch' || args[0] === 'merge')).toEqual([])
      expect(await ui.find({ key: 'toolbar:switch' })).toBeUndefined()
      await ui.unmount()
    }
  })

const SWITCH_REFUSED: readonly (readonly [string, Partial<Git>, World['status'], string])[] = [
  ['tracked changes', { dirty: true }, 'idle', 'Uncommitted changes on feat/x: commit or stash first.'],
  [
    'the default branch in another worktree',
    { elsewhere: true },
    'idle',
    'main is checked out in another worktree: nothing switched.',
  ],
  ['Claude busy', {}, 'busy', 'Claude is working: switch again when the turn ends.'],
  ['Claude waiting', {}, 'waiting', 'Claude is working: switch again when the turn ends.'],
  [
    'a git switch that fails',
    { switchFails: 'error: notes.md\nAborting' },
    'idle',
    'git switch main failed: error: notes.md Aborting',
  ],
]

for (const [name, git, status, toast] of SWITCH_REFUSED)
  test(`Switch with ${name} changes nothing and says why`, async ($, on) => {
    const world = newWorld()
    const kit = await setup($, on, world)
    world.status = status
    for (const surface of SURFACES) {
      await startOver($, kit, world, { branch: 'feat/x', ...git })
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'toolbar:switch' })
      await kit.clock.settle()
      expect(kit.toasts).toEqual([toast])
      expect(world.git.branch).toBe('feat/x')
      if (git.switchFails === undefined) expect(switches(world)).toEqual([])
      await ui.unmount()
    }
  })

test('while a Pull runs, a second Pull does nothing, and Switch and an Action are refused by name', async ($, on) => {
  const world = newWorld()
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    await startOver($, kit, world, { branch: 'feat/x' })
    let release = () => {}
    world.git.hold = new Promise(resolve => (release = resolve))
    const ui = await $.ui.mount({ ...PANE, surface })
    const pulling = ui.press({ key: 'toolbar:pull' })
    await kit.clock.settle()
    await ui.press({ key: 'toolbar:pull' })
    expect(kit.toasts).toEqual([])
    await ui.press({ key: 'toolbar:switch' })
    await ui.press({ key: 'action:40' })
    await ui.press({ key: 'run:40' })
    expect(kit.toasts).toEqual([
      'Pull main is running: Switch to main not run.',
      'Pull main is running: /implement #40 not run.',
    ])
    expect(world.git.branch).toBe('feat/x')
    expect(kit.runs).toEqual([])

    release()
    await pulling
    expect(kit.toasts.at(-1)).toBe('Pulled main from origin.')
    expect(fetches(world)).toHaveLength(2)
    await ui.press({ key: 'toolbar:switch' })
    expect(kit.toasts.at(-1)).toBe('Switched to main.')
    await ui.unmount()
  }
})

test('while an Action starts, Pull and Switch are refused by its name', async ($, on) => {
  const world = newWorld()
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    await startOver($, kit, world, { branch: 'feat/x' })
    let release = () => {}
    world.git.hold = new Promise(resolve => (release = resolve))
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'action:40' })
    const starting = ui.press({ key: 'run:40' })
    await kit.clock.settle()
    await ui.press({ key: 'toolbar:switch' })
    await ui.press({ key: 'toolbar:pull' })
    expect(kit.toasts).toEqual([
      '/implement #40 is running: Switch to main not run.',
      '/implement #40 is running: Pull main not run.',
    ])
    release()
    await starting
    expect(kit.runs).toEqual(['/clear', '/model opus', '/mattpocock-skills:implement #40'])
    await ui.unmount()
  }
})

test('a button that breaks says so in a toast and frees the lock', async ($, on) => {
  const world = newWorld()
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    await startOver($, kit, world, { branch: 'feat/x' })
    world.isInfoBroken = true
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'toolbar:switch' })
    expect(kit.toasts).toHaveLength(1)
    expect(kit.toasts[0]).toMatch(/^Switch to main failed: ./)
    world.isInfoBroken = false
    await ui.press({ key: 'toolbar:switch' })
    expect(kit.toasts.at(-1)).toBe('Switched to main.')
    await ui.unmount()
  }
})

// The New issue button (#18).

const NEW_ISSUE = '/issues:new-issue '
const openNewIssue = async ($: Parameters<TestBody>[0], surface: (typeof SURFACES)[number]) => {
  const ui = await $.ui.mount({ ...PANE, surface })
  await ui.press({ key: 'toolbar:new-issue' })
  return ui
}

test("New issue is hidden without Matt Pocock's skills", async ($, on) => {
  const world = newWorld()
  world.commands = ['issues:new-issue', 'other:triage']
  await setup($, on, world)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await toolbarOf(ui)).map(([key]) => key)).toEqual(['toolbar:refresh', 'toolbar:pull'])
    await ui.unmount()
  }
})

for (const modelPicker of [true, false])
  test(`New issue asks in a row under the toolbar, modelPicker ${modelPicker}; Cancel changes nothing`, async ($, on) => {
    const world = newWorld()
    world.draft = 'an idea'
    world.pluginConfigs = withOptions({ modelPicker, newIssueModel: 'sonnet' })
    const kit = await setup($, on, world)
    for (const surface of SURFACES) {
      await startOver($, kit, world, { branch: 'feat/x' })
      const ui = await $.ui.mount({ ...PANE, surface })
      const texts = async () => (await ui.findAll({ type: 'Text' })).map(one => one.text)
      const before = await texts()
      await ui.press({ key: 'toolbar:new-issue' })
      const added = (await texts()).filter(text => !before.includes(text))
      expect(added).toEqual([...(modelPicker ? ['[ ', ' ]'] : []), 'Clear and new issue', 'Cancel'])
      expect((await picker(ui))?.props.value).toBe(modelPicker ? 'sonnet' : undefined)
      await ui.press({ key: 'cancel:new-issue' })
      expect(await texts()).toEqual(before)
      expect([kit.runs, kit.toasts, world.gitCalls, world.draft]).toEqual([[], [], [], 'an idea'])
      await ui.unmount()
    }
  })

test("one confirm row at a time: New issue closes a card's, and a card's closes it", async ($, on) => {
  await setup($, on, newWorld())
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'action:40' })
    await ui.press({ key: 'toolbar:new-issue' })
    const asked = async () => (await ui.findAll({ type: 'Text', text: /^Clear and / })).map(one => one.text)
    expect(await asked()).toEqual(['Clear and new issue'])
    await ui.press({ key: 'action:40' })
    expect(await asked()).toEqual(['Clear and implement'])
    await ui.press({ key: 'cancel:40' })
    await ui.unmount()
  }
})

for (const [name, draft, filled] of [
  ['an empty box', '', NEW_ISSUE],
  ['a draft', 'export to CSV', `${NEW_ISSUE}export to CSV`],
  ['the command already in the box', `${NEW_ISSUE}export to CSV`, `${NEW_ISSUE}export to CSV`],
] as const)
  test(`New issue with ${name} aligns, clears, switches the model and fills the prompt, unsubmitted`, async ($, on) => {
    const world = newWorld()
    const kit = await setup($, on, world)
    for (const surface of SURFACES) {
      await startOver($, kit, world, { branch: 'feat/x', unfetched: 2 })
      world.draft = draft
      const ui = await openNewIssue($, surface)
      await ui.select({ key: 'model:new-issue', value: 'haiku' })
      await ui.press({ key: 'run:new-issue' })
      expect(kit.toasts).toEqual([])
      const steps = [
        'git fetch origin',
        'git switch main',
        'git merge --ff-only origin/main',
        '/clear',
        '/model haiku',
        `fill ${filled}`,
      ]
      expect(world.log.filter(entry => steps.includes(entry))).toEqual(steps)
      // the skill itself is never run
      expect(kit.runs).toEqual(['/clear', '/model haiku'])
      expect(world.draft).toBe(filled)
      expect(await ui.find({ key: 'run:new-issue' })).toBeUndefined()
      await ui.unmount()
    }
  })

test('New issue that cannot fill the prompt says what to type', async ($, on) => {
  const world = newWorld()
  const kit = await setup($, on, world)
  world.fillRefusal = 'dialog'
  for (const surface of SURFACES) {
    await startOver($, kit, world, {})
    const ui = await openNewIssue($, surface)
    await ui.press({ key: 'run:new-issue' })
    expect(kit.toasts).toEqual(['The prompt box took no text: type /issues:new-issue <idea>.'])
    await ui.unmount()
  }
})

const NEW_ISSUE_REFUSED: readonly (readonly [string, Partial<Git>, World['status'], string])[] = [
  ['Claude busy', {}, 'busy', 'Claude is working: run /issues:new-issue again when the turn ends.'],
  ['Claude waiting', {}, 'waiting', 'Claude is working: run /issues:new-issue again when the turn ends.'],
  ['tracked changes', { dirty: true }, 'idle', 'Uncommitted changes on main: commit or stash first.'],
  [
    'a diverged default branch',
    { ahead: 1, behind: 2 },
    'idle',
    'main has diverged from origin/main: /issues:new-issue not run.',
  ],
]
for (const [name, git, status, toast] of NEW_ISSUE_REFUSED)
  test(`New issue with ${name} is refused with a toast and leaves the session as it is`, async ($, on) => {
    const world = newWorld()
    const kit = await setup($, on, world)
    world.status = status
    world.draft = 'an idea'
    for (const surface of SURFACES) {
      await startOver($, kit, world, git)
      const ui = await openNewIssue($, surface)
      await ui.press({ key: 'run:new-issue' })
      expect(kit.toasts).toEqual([toast])
      expect([kit.runs, world.draft]).toEqual([[], 'an idea'])
      await ui.unmount()
    }
  })

test('a /model that fails leaves the prompt as it was and says so', async ($, on) => {
  const world = newWorld()
  world.modelRefusal = 'not available.'
  world.draft = 'an idea'
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    await startOver($, kit, world, {})
    const ui = await openNewIssue($, surface)
    await ui.press({ key: 'run:new-issue' })
    expect(kit.toasts).toEqual(['/issues:new-issue not run: /model opus failed: not available.'])
    expect(world.draft).toBe('an idea')
    await ui.unmount()
  }
})

test('New issue and the other exclusive operations refuse each other by name', async ($, on) => {
  const world = newWorld()
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    await startOver($, kit, world, {})
    world.draft = ''
    const ui = await $.ui.mount({ ...PANE, surface })
    // starts one operation and holds its git fetch while the others are pressed
    const during = async (start: string, others: () => Promise<void>) => {
      let release = () => {}
      world.git.hold = new Promise(resolve => (release = resolve))
      const running = ui.press({ key: start })
      await kit.clock.settle()
      await others()
      release()
      await running
    }
    await during('toolbar:pull', async () => {
      await ui.press({ key: 'toolbar:new-issue' })
      await ui.press({ key: 'run:new-issue' })
    })
    expect(kit.toasts).toEqual(['Pull main is running: /issues:new-issue not run.', 'Pulled main from origin.'])
    expect(kit.runs).toEqual([])
    kit.toasts.length = 0
    await ui.press({ key: 'toolbar:new-issue' })
    await during('run:new-issue', async () => {
      await ui.press({ key: 'toolbar:pull' })
      await ui.press({ key: 'action:40' })
      await ui.press({ key: 'run:40' })
    })
    expect(kit.toasts).toEqual([
      '/issues:new-issue is running: Pull main not run.',
      '/issues:new-issue is running: /implement #40 not run.',
    ])
    expect(world.draft).toBe(NEW_ISSUE)
    await ui.unmount()
  }
})
