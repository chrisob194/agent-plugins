import { expect, test } from 'claude-code/testing'

import {
  DAY,
  SURFACES,
  PANE,
  issue,
  ISSUES,
  setup,
  newWorld,
  withOptions,
  startOver,
  CHOICES,
  picker,
  valuesOf,
} from './world'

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

test("no action button when the first actionable label's skill is not among the commands", async ($, on) => {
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
    expect(await ui.find({ type: 'Text', text: 'Clear and triage' })).toBeDefined()
    await ui.press({ key: 'cancel:35' })
    expect(await ui.find({ type: 'Text', text: /^Clear and/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: '▶ Triage' })).toBeDefined()
    await ui.unmount()
  }
  expect(runs).toEqual([])
})

test('the run button clears the session, then runs the skill on the issue', async ($, on) => {
  const { runs, toasts } = await setup($, on, newWorld())
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'action:40' })
  expect(await ui.find({ type: 'Text', text: 'Clear and implement' })).toBeDefined()
  await ui.press({ key: 'run:40' })
  expect(runs).toEqual(['/clear', '/model opus', '/mattpocock-skills:implement #40'])
  expect(toasts).toEqual([])
  expect(await ui.find({ type: 'Text', text: /^Clear and/ })).toBeUndefined()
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
  expect(runs).toEqual(['/clear', '/model opus'])
  expect(toasts).toHaveLength(1)
  expect(toasts[0]).toMatch(/^\/implement #40 failed: ./)
  await ui.unmount()
})

// The model picker of the confirm row (#31).

const PRESELECTED: readonly (readonly [string, Record<string, unknown>, number, string, string[]])[] = [
  ['opus with no option set', {}, 40, 'opus', CHOICES],
  ['defaultModel', { defaultModel: 'haiku', triageModel: 'sonnet' }, 40, 'haiku', CHOICES],
  ['triageModel for Triage', { defaultModel: 'haiku', triageModel: 'sonnet' }, 35, 'sonnet', CHOICES],
  ['implementModel for Implement', { implementModel: 'session' }, 40, 'session', CHOICES],
  ['wayfindModel for Wayfind', { wayfindModel: 'sonnet' }, 50, 'sonnet', CHOICES],
  [
    "the Action's own option, with a defaultModel no Action uses still listed",
    { defaultModel: 'claude-fable-5-2', triageModel: 'opus', implementModel: 'haiku', wayfindModel: 'opus' },
    40,
    'haiku',
    [...CHOICES, 'claude-fable-5-2'],
  ],
  [
    'a full model id, listed too',
    { implementModel: 'claude-opus-5-6' },
    40,
    'claude-opus-5-6',
    [...CHOICES, 'claude-opus-5-6'],
  ],
]
for (const [name, options, number, value, choices] of PRESELECTED)
  test(`the picker preselects ${name}`, async ($, on) => {
    const world = newWorld()
    world.issues = [...ISSUES, issue(50, 'Map the export rewrite', ['wayfinder:map'], DAY)]
    world.pluginConfigs = withOptions(options)
    await setup($, on, world)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await picker(ui)).toBeUndefined()
      await ui.press({ key: `action:${number}` })
      const select = await picker(ui)
      expect(select?.props.value).toBe(value)
      expect(valuesOf(select)).toEqual(choices)
      await ui.press({ key: `cancel:${number}` })
      await ui.unmount()
    }
  })

test('the Action switches to the picked model after /clear and before the skill', async ($, on) => {
  const world = newWorld()
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    await startOver($, kit, world, {})
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'action:40' })
    await ui.select({ key: 'model:40', value: 'sonnet' })
    expect((await picker(ui))?.props.value).toBe('sonnet')
    await ui.press({ key: 'run:40' })
    expect(kit.runs).toEqual(['/clear', '/model sonnet', '/mattpocock-skills:implement #40'])
    expect(kit.toasts).toEqual([])
    expect(world.model).toBe('sonnet')
    await ui.unmount()
  }
})

test('a pick is dropped with its confirm row: the next one starts from the preselected model', async ($, on) => {
  await setup($, on, newWorld())
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'action:40' })
    await ui.select({ key: 'model:40', value: 'haiku' })
    await ui.press({ key: 'action:35' })
    expect((await picker(ui))?.props.value).toBe('opus')
    await ui.press({ key: 'cancel:35' })
    await ui.unmount()
  }
})

test('session runs no /model: the model and the saved default stay', async ($, on) => {
  const world = newWorld()
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    await startOver($, kit, world, {})
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'action:40' })
    await ui.select({ key: 'model:40', value: 'session' })
    await ui.press({ key: 'run:40' })
    expect(kit.runs).toEqual(['/clear', '/mattpocock-skills:implement #40'])
    expect([world.model, world.defaultModel]).toEqual(['fable', 'fable'])
    await ui.unmount()
  }
})

test('modelPicker false removes the picker and runs no /model, whatever the other options say', async ($, on) => {
  const world = newWorld()
  world.pluginConfigs = withOptions({ modelPicker: false, implementModel: 'sonnet' })
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    await startOver($, kit, world, {})
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'action:40' })
    expect(await picker(ui)).toBeUndefined()
    await ui.press({ key: 'run:40' })
    expect(kit.runs).toEqual(['/clear', '/mattpocock-skills:implement #40'])
    await ui.unmount()
  }
})

test('a refused switch runs no skill, and the toast gives the reason /model printed', async ($, on) => {
  const world = newWorld()
  world.modelRefusal = "Model 'opus' is not available. Your organization restricts model selection."
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    await startOver($, kit, world, {})
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'action:40' })
    await ui.press({ key: 'run:40' })
    expect(kit.runs).toEqual(['/clear', '/model opus'])
    expect(kit.toasts).toEqual([`/implement #40 not run: /model opus failed: ${world.modelRefusal}`])
    await ui.unmount()
  }
})

test('a /model that cannot run at all runs no skill and says so', async ($, on) => {
  const world = newWorld()
  world.failing = 'model'
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    await startOver($, kit, world, {})
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'action:40' })
    await ui.press({ key: 'run:40' })
    expect(kit.runs).toEqual(['/clear'])
    expect(kit.toasts).toHaveLength(1)
    expect(kit.toasts[0]).toMatch(/^\/implement #40 not run: \/model opus failed: ./)
    await ui.unmount()
  }
})

test('a second Action confirmed while the first one starts is refused with a toast', async ($, on) => {
  const world = newWorld()
  world.modelRefusal = ''
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    await startOver($, kit, world, {})
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'action:40' })
    const first = ui.press({ key: 'run:40' })
    await kit.clock.settle()
    await ui.press({ key: 'action:35' })
    await ui.press({ key: 'run:35' })
    expect(kit.toasts).toEqual(['/implement #40 is running: /triage #35 not run.'])
    await kit.clock.advance(5_000)
    await first
    expect(kit.runs).toEqual(['/clear', '/model opus'])
    await ui.unmount()
  }
})

test('a /model that never answers runs no skill and says so after 5 s', async ($, on) => {
  const world = newWorld()
  world.modelRefusal = ''
  const kit = await setup($, on, world)
  for (const surface of SURFACES) {
    await startOver($, kit, world, {})
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'action:40' })
    const pressed = ui.press({ key: 'run:40' })
    await kit.clock.settle()
    await kit.clock.advance(5_000)
    await pressed
    expect(kit.runs).toEqual(['/clear', '/model opus'])
    expect(kit.toasts).toEqual(['/implement #40 not run: /model opus failed: it gave no answer.'])
    await ui.unmount()
  }
})

// The look of the confirm row (#33).

const ROW_ACTIONS = [
  [35, 'Clear and triage'],
  [40, 'Clear and implement'],
  [50, 'Clear and wayfind'],
] as const
for (const modelPicker of [true, false])
  test(`the confirm row, modelPicker ${modelPicker}: right-aligned controls that name the Action, and no other text`, async ($, on) => {
    const world = newWorld()
    world.git.branch = 'feat/x'
    world.issues = [...ISSUES, issue(50, 'Map the export rewrite', ['wayfinder:map'], DAY)]
    world.pluginConfigs = withOptions({ modelPicker })
    await setup($, on, world)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      const texts = async () => (await ui.findAll({ type: 'Text' })).map(one => one.text)
      for (const [number, label] of ROW_ACTIONS) {
        const before = await texts()
        await ui.press({ key: `action:${number}` })
        const added = (await texts()).filter(text => !before.includes(text))
        expect(added).toEqual([...(modelPicker ? ['[ ', ' ]'] : []), label, 'Cancel'])
        const boxes = await ui.findAll({ type: 'Box' })
        const rows = boxes.filter(one => one.props.justifyContent === 'flex-end')
        expect(rows.map(one => one.props.flexWrap)).toEqual(['wrap'])
        const pickers = boxes.filter(one => one.key === `picker:${number}`)
        // shortcut: the hover color is not asserted, FoundElement leaves `hover` out; add it when the kit exposes it
        expect(pickers.map(one => one.props.backgroundColor)).toEqual(modelPicker ? ['#1f2430'] : [])
        await ui.press({ key: `cancel:${number}` })
      }
      await ui.unmount()
    }
  })
