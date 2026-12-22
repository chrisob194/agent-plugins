import { atom, read, update } from 'claude-code'
import type { ElementTable, EngineInterface } from 'claude-code'

import type { BranchState } from '../types'

const TOOLTIP_BG = '#46557a'
const TOOLTIP_INK = '#ffffff'
const PREFIX = 'tool:'
// The surfaces with a pointer, where a hover can reveal the tooltip; any other shows it as the label.
const HOVERING = ['terminal', 'desktop', 'vscode']

export type ToolbarButton = {
  key: string
  // terminal needs a Nerd Font, so other surfaces draw their own
  icon: { terminal: string; other: string }
  tooltip: (defaultBranch: string) => string
  // state is null when the branch state is not known
  isShown: (state: BranchState | null) => boolean
  // true when its git operations must not overlap an Action's or another button's
  isExclusive: boolean
  // closes over $: the engine refuses $ passed to a function it cannot name
  run: () => Promise<void>
}

// The key of the toolbar button holding the keyboard focus.
const focused = atom({ plugin: 'issues', key: 'focusedButton' } as const, null)

// What holds the lock shared by the exclusive buttons and the start of an Action.
let running: { key: string; name: string } | undefined

// Function declarations: the engine follows $ across an import only into those.
export async function runExclusively($: EngineInterface, key: string, name: string, work: () => Promise<void>) {
  if (running !== undefined) {
    if (running.key !== key) await $.ui.toast(`${running.name} is running: ${name} not run.`)
    return
  }
  running = { key, name }
  try {
    await work()
  } finally {
    running = undefined
  }
}

export async function followFocus($: EngineInterface, element: string | undefined) {
  await update($, focused, () => (element?.startsWith(PREFIX) ? element : null))
}

async function press($: EngineInterface, button: ToolbarButton, name: string) {
  try {
    if (button.isExclusive) await runExclusively($, button.key, name, button.run)
    else await button.run()
  } catch (err) {
    await $.ui.toast(`${name} failed: ${err instanceof Error ? err.message : String(err)}`)
  }
}

export async function drawToolbar(
  $: EngineInterface,
  { Box, Button, Text }: Pick<ElementTable, 'Box' | 'Button' | 'Text'>,
  buttons: readonly ToolbarButton[],
  state: BranchState | null,
  { surface, isFocused }: { surface: string; isFocused: boolean },
) {
  const canHover = HOVERING.includes(surface)
  const holder = isFocused ? await read($, focused) : null
  const shown = buttons
    .filter(one => one.isShown(state))
    .map(one => ({ button: one, key: PREFIX + one.key, name: one.tooltip(state?.defaultBranch ?? '') }))
  const held = canHover ? shown.find(one => one.key === holder) : undefined
  // Hovered tooltips are painted over the focused one: as wide at least, so none of it is left showing.
  const tooltip = (name: string) => (
    <Text color={TOOLTIP_INK} wrap="clip">{` ${name.padEnd(held?.name.length ?? 0)} `}</Text>
  )
  return (
    <Box flexWrap={canHover ? undefined : 'wrap'} columnGap={canHover ? 0 : 1}>
      {shown.map(one => (
        <Box key={`box:${one.key}`} flexShrink={0} hover={canHover ? { scope: one.key } : undefined}>
          <Button key={one.key} plain onPress={() => press($, one.button, one.name)}>
            {canHover ? ` ${surface === 'terminal' ? one.button.icon.terminal : one.button.icon.other} ` : one.name}
          </Button>
        </Box>
      ))}
      {canHover && (
        // An anchor after the last button: the tooltips hang off it, out of the flow, so they move nothing.
        <Box marginLeft={1}>
          {held && (
            <Box position="absolute" top={0} left={0} flexShrink={0} backgroundColor={TOOLTIP_BG}>
              {tooltip(held.name)}
            </Box>
          )}
          {shown.map(one => (
            <Box
              position="absolute"
              top={0}
              left={0}
              flexShrink={0}
              backgroundColor={TOOLTIP_BG}
              display="none"
              hover={{ scope: one.key, display: 'flex' }}
            >
              {tooltip(one.name)}
            </Box>
          ))}
        </Box>
      )}
    </Box>
  )
}
