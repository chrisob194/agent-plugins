// PROTOTYPE for #35, throwaway: never merge to main.
// Question: which icons, tooltip and place suit the pane header's toolbar?
// Chosen: C, Font Awesome, 3-cell buttons, no extra space for wide glyphs (the defaults below).
// Three variants of the header, switched from the bar at the pane's bottom; presses are stubs.
import { atom, read, update } from 'claude-code'
import type { ElementTable, EngineInterface, RenderChildren } from 'claude-code'

import type { BranchState, PrototypeState } from '../types'

const START: PrototypeState = { variant: 'C', icons: 0, where: 'real', pad: 1, wide: false, focused: null }
const prototype = atom({ plugin: 'issues', key: 'prototype' } as const, START)

const VARIANTS = {
  A: 'icons beside the branch, tooltip above',
  B: 'icons beside the project, tooltip to their left',
  C: 'own row, name beside the icons',
} as const
const WHERE = ['real', 'default', 'feature', 'unknown'] as const
// refresh, switch to default, pull
const ICONS: { name: string; glyphs: [string, string, string] }[] = [
  { name: 'Nerd: Font Awesome', glyphs: ['\uf021', '\uf015', '\uf019'] },
  { name: 'Nerd: Codicons', glyphs: ['\ueb37', '\ueb06', '\ueb40'] },
  { name: 'Unicode 1', glyphs: ['↻', '⌂', '⇣'] },
  { name: 'Unicode 2', glyphs: ['⟳', '⎇', '↓'] },
]
const TIP_BG = '#46557a'

// Function declarations: the engine follows $ across an import only into those.
export async function focusPrototype($: EngineInterface, element: string | undefined) {
  await update($, prototype, prev => ({ ...prev, focused: element ?? null }))
}

type Parts = {
  project: RenderChildren
  refreshed: RenderChildren
  indicator: (state: BranchState) => RenderChildren
}

export async function drawPrototype(
  $: EngineInterface,
  { Box, Button, Text }: Pick<ElementTable, 'Box' | 'Button' | 'Text'>,
  real: BranchState | null,
  { project, refreshed, indicator }: Parts,
) {
  const now = await read($, prototype)
  const set = (change: Partial<PrototypeState>) => update($, prototype, prev => ({ ...prev, ...change }))
  const fake = { remote: 'origin', defaultBranch: 'main', drift: { ahead: 0, behind: 3 } }
  const state: BranchState | null =
    now.where === 'real'
      ? real
      : now.where === 'unknown'
        ? null
        : { ...fake, branch: now.where === 'default' ? 'main' : 'feat/35-toolbar', dirty: now.where === 'feature' }

  // A non-Mono Nerd Font paints an icon two cells wide but it counts as one: one more space on its right centers it.
  const isNerd = ICONS[now.icons]!.name.startsWith('Nerd')
  const before = ' '.repeat(now.pad)
  const after = ' '.repeat(now.pad + (isNerd && now.wide ? 1 : 0))
  const cells = before.length + 1 + after.length
  const [refresh, home, pull] = ICONS[now.icons]!.glyphs
  const buttons = [
    { key: 'tool:refresh', icon: refresh, tip: 'Refresh', isShown: true },
    { key: 'tool:switch', icon: home, tip: `Switch to ${state?.defaultBranch}`, isShown: state !== null && state.branch !== state.defaultBranch },
    { key: 'tool:pull', icon: pull, tip: `Pull ${state?.defaultBranch}`, isShown: state !== null },
  ].filter(one => one.isShown)

  // The tooltip hangs off the whole group in B and C, off its own icon in A.
  const tool = (one: (typeof buttons)[number], place: { top?: number; left?: number; right?: number }) => (
    <Box key={`box:${one.key}`} flexShrink={0}>
      <Button key={one.key} plain onPress={() => $.ui.toast(`PROTOTYPE: would run ${one.tip}`)}>
        {before + one.icon + after}
      </Button>
      <Box
        position="absolute"
        {...place}
        flexShrink={0}
        backgroundColor={TIP_BG}
        // the engine refuses a hover display on a Box already shown
        {...(now.focused === one.key ? {} : { display: 'none' as const, hover: { display: 'flex' as const } })}
      >
        <Text color="#ffffff" wrap="clip">{` ${one.tip} `}</Text>
      </Box>
    </Box>
  )
  const spread = (left: RenderChildren, right: RenderChildren) => (
    <Box justifyContent="space-between" columnGap={2}>
      <Box flexShrink={1}>{left}</Box>
      <Box flexShrink={0}>{right}</Box>
    </Box>
  )
  const where = state && indicator(state)

  const headerA = () => (
    <Box flexDirection="column">
      <Box flexWrap="wrap" justifyContent="space-between" columnGap={2}>
        {project}
        {refreshed}
      </Box>
      {spread(where, buttons.map(one => tool(one, { top: -1, right: 0 })))}
    </Box>
  )
  const headerB = () => (
    <Box flexDirection="column">
      {spread(project, buttons.map((one, i) => tool(one, { top: 0, right: cells * (i + 1) })))}
      <Box flexWrap="wrap" justifyContent="space-between" columnGap={2}>
        {where}
        {refreshed}
      </Box>
    </Box>
  )
  const headerC = () => (
    <Box flexDirection="column">
      <Box flexWrap="wrap" justifyContent="space-between" columnGap={2}>
        {project}
        {refreshed}
      </Box>
      {where}
      <Box>{buttons.map((one, i) => tool(one, { top: 0, left: cells * (buttons.length - i) + 1 }))}</Box>
    </Box>
  )
  const header = { A: headerA, B: headerB, C: headerC }[now.variant]()

  const next = <T,>(list: readonly T[], one: T, by = 1) => list[(list.indexOf(one) + by + list.length) % list.length]!
  const keys = ['A', 'B', 'C'] as const
  const switcher = (
    <Box flexDirection="column" borderStyle="round" borderColor="#c792ea">
      <Text color="#c792ea" bold>{`PROTOTYPE ${now.variant}: ${VARIANTS[now.variant]}`}</Text>
      <Box flexWrap="wrap" columnGap={1}>
        <Button key="proto:prev" hotkey="[" onPress={() => set({ variant: next(keys, now.variant, -1) })}>◀</Button>
        <Button key="proto:next" hotkey="]" onPress={() => set({ variant: next(keys, now.variant) })}>▶</Button>
        <Button key="proto:icons" hotkey="i" onPress={() => set({ icons: (now.icons + 1) % ICONS.length })}>
          <Text>{`icons: ${ICONS[now.icons]!.name}`}</Text>
        </Button>
        <Button key="proto:where" hotkey="b" onPress={() => set({ where: next(WHERE, now.where) })}>
          <Text>{`branch: ${now.where}`}</Text>
        </Button>
        <Button key="proto:pad" hotkey="s" onPress={() => set({ pad: (now.pad % 3) + 1 })}>
          <Text>{`size: ${cells} cells`}</Text>
        </Button>
        <Button key="proto:wide" hotkey="g" onPress={() => set({ wide: !now.wide })}>
          <Text>{`Nerd glyph: ${now.wide ? 2 : 1} wide`}</Text>
        </Button>
      </Box>
    </Box>
  )
  return { header, switcher }
}
