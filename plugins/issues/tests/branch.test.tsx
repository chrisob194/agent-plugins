import { expect, test } from 'claude-code/testing'

import {
  SURFACES,
  TRACKERS,
  GLYPH,
  onBranch,
  exactly,
  leaf,
  PANE,
  BAND,
  type Git,
  type World,
  setup,
  newWorld,
  fetches,
  startOver,
} from './world'

// Branch state, Drift, Pull and Alignment (#16).

// A toolbar button's label where a pointer can reveal its tooltip.
const TOOL_ICON = /^ [\uf021\uf015\uf019\uf067\uf1da↻⌂⇣+↶] $/

for (const tracker of TRACKERS)
  test(`${tracker}: the default branch comes from the tracker and the indicator shows it`, async ($, on) => {
    const world = newWorld(tracker)
    world.defaultBranch = 'trunk'
    world.git.branch = 'trunk'
    await setup($, on, world)
    expect(world.gitCalls).toContainEqual(['rev-list', '--left-right', '--count', 'trunk...origin/trunk'])
    for (const surface of SURFACES)
      for (const mount of [PANE, BAND]) {
        const ui = await $.ui.mount({ ...mount, surface })
        expect(
          await ui.find({ type: 'Text', text: exactly(onBranch(surface, 'trunk')) }),
          `${mount.component} ${surface}`,
        ).toBeDefined()
        await ui.unmount()
      }
  })

const INDICATOR: readonly (readonly [string, Partial<Git>, string])[] = [
  ['on the default branch and aligned', {}, 'main'],
  ['on the default branch and behind', { behind: 3 }, 'main [⇣3]'],
  ['on the default branch and ahead', { ahead: 2 }, 'main [⇡2]'],
  ['on the default branch, diverged', { ahead: 1, behind: 2 }, 'main [⇕⇡1⇣2]'],
  ['on the default branch with tracked changes, behind', { dirty: true, behind: 3 }, 'main [!⇣3]'],
  [
    'on another branch with tracked changes, default behind',
    { branch: 'feat/x', dirty: true, behind: 3 },
    'feat/x [!] · main ⇣3',
  ],
  ['on another branch, all clean', { branch: 'feat/x' }, 'feat/x'],
  ['with untracked files only (shown as clean)', { untracked: true }, 'main'],
]

for (const [name, git, shown] of INDICATOR)
  test(`indicator ${name}: on ${shown}`, async ($, on) => {
    const world = newWorld()
    world.git = { ...world.git, ...git }
    await setup($, on, world)
    for (const surface of SURFACES)
      for (const mount of [PANE, BAND]) {
        const ui = await $.ui.mount({ ...mount, surface })
        expect(
          await ui.find({ type: 'Text', text: exactly(onBranch(surface, shown)) }),
          `${mount.component} ${surface}`,
        ).toBeDefined()
        await ui.unmount()
      }
  })

test('the indicator paints the branch purple, changes red and a clean state green', async ($, on) => {
  const world = newWorld()
  world.git.dirty = true
  const { clock } = await setup($, on, world)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await leaf(ui, `${GLYPH[surface]} main`))?.props.color).toBe('#c792ea')
    expect((await ui.findAll({ type: 'Text', text: exactly(' [!]') })).at(-1)?.props.color).toBe('#f07178')
    await ui.unmount()
  }
  world.git.dirty = false
  await $.tool.call({ tool: 'Bash', command: 'git commit -am wip' })
  await clock.settle()
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await leaf(ui, `${GLYPH[surface]} main`))?.props.color).toBe('#c3e88d')
    await ui.unmount()
  }
})

for (const [name, change] of [
  ['outside a git repo', (world: World) => (world.git.repo = false)],
  ['without a remote', (world: World) => (world.remote = null)],
] as const)
  test(`the indicator and the toolbar buttons that need a branch are hidden ${name}`, async ($, on) => {
    const world = newWorld()
    change(world)
    await setup($, on, world)
    for (const surface of SURFACES)
      for (const mount of [PANE, BAND]) {
        const ui = await $.ui.mount({ ...mount, surface })
        expect(await ui.find({ type: 'Text', text: /^on / }), `${mount.component} ${surface}`).toBeUndefined()
        expect((await ui.findAll({ type: 'Button', text: TOOL_ICON })).map(one => one.key)).toEqual(
          mount === PANE ? ['toolbar:refresh', 'toolbar:new-issue'] : [],
        )
        await ui.unmount()
      }
  })

test('after the agent runs git switch the indicator follows, without a fetch or an issue refetch', async ($, on) => {
  const world = newWorld()
  const { clock } = await setup($, on, world)
  world.gitCalls = []
  world.git.branch = 'feat/x'
  await $.tool.call({ tool: 'Bash', command: 'git switch -c feat/x' })
  await clock.settle()
  expect(world.issueCalls).toBe(1)
  expect(fetches(world)).toEqual([])
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: exactly(onBranch(surface, 'feat/x')) })).toBeDefined()
    await ui.unmount()
  }
})

test('only state-changing git commands recompute the branch state', async ($, on) => {
  const world = newWorld()
  const { clock } = await setup($, on, world)
  for (const command of ['git status', 'git log --oneline', 'git diff', 'ls', 'git branch -a']) {
    world.gitCalls = []
    await $.tool.call({ tool: 'Bash', command })
    await clock.settle()
    expect(world.gitCalls, command).toEqual([])
  }
  for (const command of [
    'git switch main',
    'git checkout -b feat/y',
    'git pull',
    'git merge feat/x',
    'git commit -m "x"',
    'git push origin main',
    'git stash push -m tag',
    'git reset --hard HEAD~1',
    'cd sub && git -C .. switch main',
    'git --no-pager rebase origin/main',
    'git fetch origin',
  ]) {
    world.gitCalls = []
    await $.tool.call({ tool: 'Bash', command })
    await clock.settle()
    expect(world.gitCalls, command).toContainEqual(['rev-parse', '--abbrev-ref', 'HEAD'])
  }
})

test(
  'refreshes never fetch: session start, timed, on prompt, after an issue command',
  { options: { refreshMinutes: 2 } },
  async ($, on) => {
    const world = newWorld()
    world.git.unfetched = 4
    const { clock } = await setup($, on, world)
    await clock.advance(2 * 60_000)
    await clock.settle()
    await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
    await $.tool.call({ tool: 'Bash', command: 'glab issue list' })
    await clock.settle()
    expect(world.issueCalls).toBeGreaterThan(2)
    expect(world.gitCalls.length).toBeGreaterThan(0)
    expect(fetches(world)).toEqual([])
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: exactly(onBranch(surface, 'main')) })).toBeDefined()
      await ui.unmount()
    }
  },
)

test('Pull on the default branch fetches and fast-forwards it', async ($, on) => {
  const world = newWorld()
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    await startOver($, kit, world, { unfetched: 3 })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'toolbar:pull' })
    await kit.clock.settle()
    expect(world.gitCalls).toContainEqual(['fetch', 'origin'])
    expect(world.gitCalls).toContainEqual(['merge', '--ff-only', 'origin/main'])
    expect(world.git.behind).toBe(0)
    expect(kit.toasts).toEqual(['Pulled main from origin.'])
    expect(await ui.find({ type: 'Text', text: exactly(onBranch(surface, 'main')) })).toBeDefined()
    await ui.unmount()
  }
})

test('Pull on another branch fast-forwards the default branch without switching', async ($, on) => {
  const world = newWorld()
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    await startOver($, kit, world, { branch: 'feat/x', unfetched: 2 })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'toolbar:pull' })
    await kit.clock.settle()
    expect(world.gitCalls).toContainEqual(['fetch', 'origin', 'main:main'])
    expect(world.gitCalls.filter(args => args[0] === 'switch' || args[0] === 'merge')).toEqual([])
    expect(world.git).toMatchObject({ branch: 'feat/x', behind: 0 })
    expect(kit.toasts).toEqual(['Pulled main from origin.'])
    expect(await ui.find({ type: 'Text', text: exactly(onBranch(surface, 'feat/x')) })).toBeDefined()
    await ui.unmount()
  }
})

const PULL_REFUSED: readonly (readonly [string, Partial<Git>, string])[] = [
  ['the default branch has diverged', { ahead: 1, behind: 2 }, 'main has diverged from origin/main: nothing pulled.'],
  [
    'the default branch is checked out in another worktree',
    { branch: 'feat/x', elsewhere: true, unfetched: 2 },
    'main is checked out in another worktree: nothing pulled.',
  ],
]

for (const [name, git, toast] of PULL_REFUSED)
  test(`Pull changes nothing when ${name}`, async ($, on) => {
    const world = newWorld()
    const kit = await setup($, on, world)
    for (const surface of SURFACES) {
      await startOver($, kit, world, git)
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'toolbar:pull' })
      await kit.clock.settle()
      expect(kit.toasts).toEqual([toast])
      expect(world.gitCalls.filter(args => args[0] === 'merge' || (args.length === 3 && args[0] === 'fetch'))).toEqual(
        [],
      )
      await ui.unmount()
    }
  })

test('an Action on a clean tree switches to the default branch and fast-forwards it, then clears and runs', async ($, on) => {
  const world = newWorld()
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    await startOver($, kit, world, { branch: 'feat/x', unfetched: 2 })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'action:40' })
    await ui.press({ key: 'run:40' })
    expect(kit.toasts).toEqual([])
    expect(kit.runs).toEqual(['/clear', '/model opus', '/mattpocock-skills:implement #40'])
    const at = (entry: string) => world.log.indexOf(entry)
    expect(at('git fetch origin')).toBeGreaterThanOrEqual(0)
    expect(at('git fetch origin')).toBeLessThan(at('git switch main'))
    expect(at('git switch main')).toBeLessThan(at('git merge --ff-only origin/main'))
    expect(at('git merge --ff-only origin/main')).toBeLessThan(at('/clear'))
    expect(at('/clear')).toBeLessThan(at('/mattpocock-skills:implement #40'))
    expect(world.git).toMatchObject({ branch: 'main', behind: 0 })
    expect(await ui.find({ type: 'Text', text: exactly(onBranch(surface, 'main')) })).toBeDefined()
    await ui.unmount()
  }
})

test('an Action with untracked files only still runs', async ($, on) => {
  const world = newWorld()
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    await startOver($, kit, world, { untracked: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'action:40' })
    await ui.press({ key: 'run:40' })
    expect(kit.toasts).toEqual([])
    expect(kit.runs).toEqual(['/clear', '/model opus', '/mattpocock-skills:implement #40'])
    await ui.unmount()
  }
})

const ACTION_REFUSED: readonly (readonly [string, Partial<Git>, string])[] = [
  ['tracked changes', { branch: 'feat/x', dirty: true }, 'Uncommitted changes on feat/x: commit or stash first.'],
  ['a diverged default branch', { ahead: 1, behind: 2 }, 'main has diverged from origin/main: /implement #40 not run.'],
  [
    'the default branch in another worktree',
    { branch: 'feat/x', elsewhere: true },
    'main is checked out in another worktree: /implement #40 not run.',
  ],
  [
    'an untracked file in the way of the switch',
    {
      branch: 'feat/x',
      switchFails:
        'error: The following untracked working tree files would be overwritten by checkout:\n\tnotes.md\nPlease move or remove them before you switch branches.\nAborting',
    },
    'git switch main failed: error: The following untracked working tree files would be overwritten by checkout: notes.md Please move or remove them before you switch branches. Aborting. /implement #40 not run.',
  ],
]

for (const [name, git, toast] of ACTION_REFUSED)
  test(`an Action with ${name} is refused with a toast: no /clear, no skill`, async ($, on) => {
    const world = newWorld()
    const kit = await setup($, on, world)
    for (const surface of SURFACES) {
      await startOver($, kit, world, git)
      const before = world.git.branch
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'action:40' })
      await ui.press({ key: 'run:40' })
      expect(kit.toasts).toEqual([toast])
      expect(kit.runs).toEqual([])
      expect(world.git.branch).toBe(before)
      expect(world.gitCalls).toContainEqual(['fetch', 'origin'])
      expect(world.gitCalls.filter(args => args[0] === 'merge')).toEqual([])
      if (git.dirty || git.ahead) expect(world.gitCalls.filter(args => args[0] === 'switch')).toEqual([])
      await ui.unmount()
    }
  })
