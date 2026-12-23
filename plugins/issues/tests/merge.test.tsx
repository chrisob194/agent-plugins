import { expect, test } from 'claude-code/testing'

import { SURFACES, TRACKERS, type Mounted, PANE, history, mr, newWorld, setup } from './world'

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
