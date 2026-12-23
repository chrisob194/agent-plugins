import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import {
  SURFACES,
  TRACKERS,
  type Tracker,
  CLI,
  exactly,
  PANE,
  type World,
  setup,
  SKILLS,
  newWorld,
  withOptions,
  startOver,
  CHOICES,
  picker,
  valuesOf,
  toolbarOf,
} from './world'

// The Retro button (#38).

const RETRO = 'mattpocock-skills:retro'
const retroWorld = (tracker?: Tracker) => {
  const world = newWorld(tracker)
  world.commands = [...SKILLS, RETRO]
  return world
}
const openRetro = async ($: Parameters<TestBody>[0], surface: (typeof SURFACES)[number]) => {
  const ui = await $.ui.mount({ ...PANE, surface })
  await ui.press({ key: 'toolbar:retro' })
  return ui
}

test('Retro is the last toolbar button, with its tooltip, only when its skill is installed', async ($, on) => {
  const world = retroWorld()
  await setup($, on, world)
  const icon = { terminal: ' \uf1da ', desktop: ' ↶ ' }
  for (const surface of SURFACES) {
    world.commands = [...SKILLS, RETRO]
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await toolbarOf(ui)).at(-1)).toEqual(['toolbar:retro', icon[surface]])
    const tooltips = (await ui.findAll({ type: 'Box' })).filter(one => one.props.position === 'absolute')
    expect(tooltips.at(-1)?.text.trim()).toBe('Retro')
    await ui.unmount()
    // other skills of the same plugin are not enough
    world.commands = [...SKILLS]
    const without = await $.ui.mount({ ...PANE, surface })
    expect((await toolbarOf(without)).map(([key]) => key)).not.toContain('toolbar:retro')
    await without.unmount()
  }
})

for (const modelPicker of [true, false])
  test(`Retro asks where to run, modelPicker ${modelPicker}: both modes, no picker; Cancel changes nothing`, async ($, on) => {
    const world = retroWorld()
    world.pluginConfigs = withOptions({ modelPicker, defaultModel: 'opus' })
    const kit = await setup($, on, world)
    for (const surface of SURFACES) {
      await startOver($, kit, world, { branch: 'feat/x' })
      const ui = await $.ui.mount({ ...PANE, surface })
      const texts = async () => (await ui.findAll({ type: 'Text' })).map(one => one.text)
      const before = await texts()
      await ui.press({ key: 'toolbar:retro' })
      const added = (await texts()).filter(text => !before.includes(text))
      expect(added).toEqual(['Retro in this session', 'Retro in a fork on haiku', 'Cancel'])
      expect(await picker(ui)).toBeUndefined()
      await ui.press({ key: 'cancel:retro' })
      expect(await texts()).toEqual(before)
      expect([kit.runs, kit.toasts, world.gitCalls]).toEqual([[], [], []])
      await ui.unmount()
    }
  })

test('Retro in this session runs the skill alone: no Alignment, no /clear, no /model', async ($, on) => {
  const world = retroWorld()
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    await startOver($, kit, world, { branch: 'feat/x', dirty: true })
    const ui = await openRetro($, surface)
    await ui.press({ key: 'run:retro' })
    expect(kit.runs).toEqual([`/${RETRO}`])
    expect([kit.toasts, world.gitCalls]).toEqual([[], []])
    expect(await ui.find({ key: 'run:retro' })).toBeUndefined()
    await ui.unmount()
  }
})

for (const status of ['busy', 'waiting'] as const)
  test(`Retro in this session is refused while the session is ${status}`, async ($, on) => {
    const world = retroWorld()
    const kit = await setup($, on, world)
    world.status = status
    for (const surface of SURFACES) {
      await startOver($, kit, world, {})
      const ui = await openRetro($, surface)
      await ui.press({ key: 'run:retro' })
      expect(kit.toasts).toEqual(['Claude is working: run /retro again when the turn ends.'])
      expect(kit.runs).toEqual([])
      await ui.unmount()
    }
  })

test('a retro command that breaks in this session says so', async ($, on) => {
  const world = retroWorld()
  world.failing = RETRO
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    await startOver($, kit, world, {})
    const ui = await openRetro($, surface)
    await ui.press({ key: 'run:retro' })
    expect(kit.toasts).toHaveLength(1)
    expect(kit.toasts[0]).toMatch(/^\/retro failed: ./)
    await ui.unmount()
  }
})

const PUBLISHED = {
  github: 'https://github.com/team/my-project/issues/77',
  gitlab: 'https://gitlab.example.com/team/my-project/-/issues/77',
}
const STARTED = 'Retro started in a fork on haiku: a toast will say how it ends.'
// The values that follow a flag, up to the next one.
const after = (argv: string[], flag: string) => {
  const rest = argv.slice(argv.indexOf(flag) + 1)
  const end = rest.findIndex(one => one.startsWith('--'))
  return end < 0 ? rest : rest.slice(0, end)
}

for (const tracker of TRACKERS)
  test(`${tracker}: Retro in a fork resumes a copy of the session and may only read and use the tracker's issue commands`, async ($, on) => {
    const world = retroWorld(tracker)
    const kit = await setup($, on, world)
    for (const surface of SURFACES) {
      await startOver($, kit, world, { branch: 'feat/x', dirty: true })
      world.forks = []
      const ui = await openRetro($, surface)
      await ui.press({ key: 'fork:retro' })
      await kit.clock.settle()
      expect(world.forks).toHaveLength(1)
      const { argv, timeoutMs } = world.forks[0]!
      expect(argv.slice(0, 2)).toEqual(['claude', '-p'])
      expect(argv[2]).toMatch(/^\/mattpocock-skills:retro /)
      expect(after(argv, '--resume')).toEqual(['5e55-10n'])
      for (const flag of ['--fork-session', '--no-session-persistence', '--restricted', '--strict-mcp-config'])
        expect(argv).toContain(flag)
      expect(after(argv, '--model')).toEqual(['haiku'])
      expect(after(argv, '--permission-mode')).toEqual(['dontAsk'])
      expect(after(argv, '--permission-prompts')).toEqual(['none'])
      expect(after(argv, '--output-format')).toEqual(['json'])
      expect(after(argv, '--plugin-dir')).toEqual(['/plugins/matt'])
      expect(after(argv, '--tools')).toEqual(['Bash,Read,Grep,Glob,Skill'])
      const cli = CLI[tracker]
      expect(after(argv, '--allowedTools')).toEqual([
        `Bash(${cli} issue list *)`,
        `Bash(${cli} issue view *)`,
        `Bash(${cli} issue create *)`,
        'Skill(mattpocock-skills:*)',
      ])
      expect(timeoutMs).toBe(600_000)
      // the session itself is left as it was
      expect([
        kit.runs,
        world.gitCalls.filter(args => args[0] !== 'rev-parse' && args[0] !== 'status' && args[0] !== 'rev-list'),
      ]).toEqual([[], []])
      await ui.unmount()
    }
  })

for (const [value, model] of [
  ['sonnet', 'sonnet'],
  ['claude-haiku-9', 'claude-haiku-9'],
  ['', 'haiku'],
  ['session', 'haiku'],
] as const)
  test(`retroModel '${value}' forks on ${model}, named in the row, and stays out of the other pickers`, async ($, on) => {
    const world = retroWorld()
    world.pluginConfigs = withOptions({ retroModel: value, defaultModel: 'opus' })
    const kit = await setup($, on, world)
    for (const surface of SURFACES) {
      world.forks = []
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'action:40' })
      expect(valuesOf(await picker(ui))).toEqual(CHOICES)
      await ui.press({ key: 'toolbar:retro' })
      expect(await ui.find({ type: 'Text', text: exactly(`Retro in a fork on ${model}`) })).toBeDefined()
      await ui.press({ key: 'fork:retro' })
      await kit.clock.settle()
      expect(after(world.forks[0]!.argv, '--model')).toEqual([model])
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: a forked retro that publishes toasts the link and refreshes the pane`, async ($, on) => {
    const world = retroWorld(tracker)
    world.forkEnds = { said: `Published.\n\n**ISSUE: ${PUBLISHED[tracker]}**` }
    const kit = await setup($, on, world)
    for (const surface of SURFACES) {
      await startOver($, kit, world, {})
      const before = world.issueCalls
      const ui = await openRetro($, surface)
      await ui.press({ key: 'fork:retro' })
      await kit.clock.settle()
      expect(kit.toasts).toEqual([STARTED, `Retro published ${PUBLISHED[tracker]}`])
      expect(world.issueCalls).toBe(before + 1)
      expect(await ui.find({ type: 'Text', text: /after a retro$/ })).toBeDefined()
      await ui.unmount()
    }
  })

const RETRO_ENDS: readonly (readonly [string, Partial<World>, string | RegExp])[] = [
  [
    'finds nothing',
    { forkEnds: { said: '**NO ISSUE:** è già tutto nella #12.' } },
    'Retro published no issue: è già tutto nella #12.',
  ],
  [
    'says neither',
    { forkEnds: { said: 'All done!' } },
    'Retro failed: it ended with neither an issue link nor a reason.',
  ],
  [
    'names a link that is no issue',
    { forkEnds: { said: 'ISSUE: https://github.com/team/my-project' } },
    'Retro failed: it ended with neither an issue link nor a reason.',
  ],
  [
    'cannot resume',
    { forkEnds: { stderr: 'No conversation found with session ID: 5e55-10n\n' } },
    'Retro failed: No conversation found with session ID: 5e55-10n',
  ],
  [
    'reports an error',
    { forkEnds: { said: 'Prompt is too long', exitCode: 1, isError: true } },
    'Retro failed: Prompt is too long',
  ],
  ['times out', { forkEnds: { deny: 'claude timed out after 600000 ms' } }, /^Retro failed: ./],
  ['finds no skills folder', { plugins: [] }, "Retro failed: the folder of Matt Pocock's skills was not found."],
]
for (const [name, ends, toast] of RETRO_ENDS)
  test(`a forked retro that ${name} says so, and another can start; only one that failed, and may have published, refreshes`, async ($, on) => {
    const world = Object.assign(retroWorld(), ends)
    const kit = await setup($, on, world)
    for (const surface of SURFACES) {
      await startOver($, kit, world, {})
      const before = world.issueCalls
      const ui = await openRetro($, surface)
      for (let run = 0; run < 2; run++) {
        kit.toasts.length = 0
        if (run > 0) await ui.press({ key: 'toolbar:retro' })
        await ui.press({ key: 'fork:retro' })
        await kit.clock.settle()
        expect(kit.toasts).toHaveLength(2)
        expect(kit.toasts[0]).toBe(STARTED)
        expect(kit.toasts[1]).toMatch(typeof toast === 'string' ? exactly(toast) : toast)
      }
      expect(world.issueCalls).toBe('forkEnds' in ends && name === 'finds nothing' ? before : before + 2)
      await ui.unmount()
    }
  })

const plugin = (scope: string, version: string, projectPath?: string, enabled = true) => ({
  id: 'mattpocock-skills@mattpocock',
  scope,
  enabled,
  projectPath,
  installPath: `/plugins/${version}`,
})
const COPIES: readonly (readonly [string, unknown[], string])[] = [
  [
    'the project over the user',
    [plugin('project', '1', '/work/other'), plugin('user', '2'), plugin('project', '3', '/work/repo')],
    '/plugins/3',
  ],
  [
    'the nearest project',
    [plugin('project', '1', '/work/repo'), plugin('project', '2', '/work/repo/packages/app')],
    '/plugins/2',
  ],
  ['the user over another project', [plugin('project', '1', '/work/rep'), plugin('user', '2')], '/plugins/2'],
  [
    'any enabled one last',
    [plugin('project', '1', '/work/repo', false), plugin('project', '2', '/work/other')],
    '/plugins/2',
  ],
]
for (const [name, plugins, dir] of COPIES)
  test(`the fork loads the installed copy of the skills of ${name}`, async ($, on) => {
    const world = Object.assign(retroWorld(), { plugins })
    const kit = await setup($, on, world)
    for (const surface of SURFACES) {
      world.forks = []
      const ui = await openRetro($, surface)
      await ui.press({ key: 'fork:retro' })
      await kit.clock.settle()
      expect(after(world.forks[0]!.argv, '--plugin-dir')).toEqual([dir])
      await ui.unmount()
    }
  })

test('retroModel is read when the row opens, before any refresh has', async ($, on) => {
  const world = retroWorld()
  world.pluginConfigs = withOptions({ retroModel: 'sonnet' })
  let release = () => {}
  world.hold = new Promise(resolve => (release = resolve))
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    const ui = await openRetro($, surface)
    expect(await ui.find({ type: 'Text', text: /^Retro in a fork on sonnet$/ })).toBeDefined()
    await ui.press({ key: 'cancel:retro' })
    await ui.unmount()
  }
  release()
  await kit.clock.settle()
})

const FORK_REFUSED: readonly (readonly [string, Partial<World>, string])[] = [
  ['Claude busy', { status: 'busy' }, 'Claude is working: run /retro again when the turn ends.'],
  ['Claude waiting', { status: 'waiting' }, 'Claude is working: run /retro again when the turn ends.'],
  [
    'a transcript not written yet',
    { hasTranscript: false },
    'This session has no transcript on this machine: nothing to fork.',
  ],
  ['no transcript', { transcriptPath: '' }, 'This session has no transcript on this machine: nothing to fork.'],
]
for (const [name, state, toast] of FORK_REFUSED)
  test(`Retro in a fork with ${name} is refused with a toast`, async ($, on) => {
    const world = Object.assign(retroWorld(), state)
    const kit = await setup($, on, world)
    for (const surface of SURFACES) {
      await startOver($, kit, world, {})
      const ui = await openRetro($, surface)
      await ui.press({ key: 'fork:retro' })
      await kit.clock.settle()
      expect([kit.toasts, world.forks]).toEqual([[toast], []])
      expect(await ui.find({ key: 'fork:retro' })).toBeUndefined()
      await ui.unmount()
    }
  })

// shortcut: the kit cannot mint the /clear's session.load { id }, so the swap runs via session.start; revisit when it can
test('while a forked retro runs another is refused, the session stays usable, and a session swap loses nothing', async ($, on) => {
  const world = retroWorld()
  world.forkEnds = { said: `ISSUE: ${PUBLISHED.gitlab}` }
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    await startOver($, kit, world, {})
    world.forks = []
    let release = () => {}
    world.forkHold = new Promise(resolve => (release = resolve))
    const ui = await openRetro($, surface)
    await ui.press({ key: 'fork:retro' })
    await kit.clock.settle()
    await ui.press({ key: 'toolbar:retro' })
    await ui.press({ key: 'fork:retro' })
    await kit.clock.settle()
    expect(kit.toasts).toEqual([STARTED, 'A forked retro is already running: wait for its toast.'])
    expect(world.forks).toHaveLength(1)
    await ui.press({ key: 'toolbar:retro' })
    await ui.press({ key: 'run:retro' })
    expect(kit.runs).toEqual([`/${RETRO}`])
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await kit.clock.settle()
    release()
    await kit.clock.settle()
    expect(kit.toasts.at(-1)).toBe(`Retro published ${PUBLISHED.gitlab}`)
    await ui.unmount()
  }
})
