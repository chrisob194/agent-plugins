import type { EngineInterface } from 'claude-code'

import type { Models } from '../types'

// The picker's value that runs no /model.
export const SESSION = 'session'
export const CHOICES = ['opus', 'sonnet', 'haiku', SESSION]
export const DEFAULT_MODELS: Models = {
  isOffered: true,
  default: 'opus',
  triage: 'opus',
  implement: 'opus',
  wayfind: 'opus',
  newIssue: 'opus',
}
// Where a forked retro runs unless the options say otherwise: it only reads, so a cheap model does.
export const DEFAULT_RETRO_MODEL = 'haiku'

// shortcut: the outcome is read from the row's kind and markup, which the types leave open; replace when $.command.run answers it
const ANSWER_MS = 5_000

// The transcript row a command leaves, as session.append hands it.
export type Row = { type: string; content: readonly { type: string; text?: unknown }[] }

// The /model run whose output row is awaited.
let awaited: { model: string; isEchoed: boolean; settle: (failure: string | undefined) => void } | undefined

// Hears every command row; the output row follows the one that echoes the command.
export const hearRow = (row: Row) => {
  if (awaited === undefined) return
  const text = row.content.map(block => (typeof block.text === 'string' ? block.text : '')).join('')
  if (text.includes('<command-name>/model</command-name>')) {
    awaited.isEchoed = text.includes(`<command-args>${awaited.model}</command-args>`)
    return
  }
  const said = /^<local-command-std(?:out|err)>([\s\S]*)<\/local-command-std(?:out|err)>$/.exec(text)?.[1]
  if (!awaited.isEchoed || said === undefined) return
  // the engine files a switch that took as a user row, for the model to read, and a refusal as a notice
  awaited.settle(row.type === 'user' ? undefined : said.trim() || 'it gave no reason.')
}

// Answers why /model failed, undefined when it took; a function declaration, as the engine follows $ past an import into nothing else.
export async function switchModel($: EngineInterface, model: string): Promise<string | undefined> {
  let settle: (failure: string | undefined) => void = () => {}
  const answer = new Promise<string | undefined>(resolve => {
    settle = resolve
  })
  awaited = { model, isEchoed: false, settle }
  try {
    await $.command.run({ command: 'model', args: model })
    // the row can land after the run resolves
    const timer = $.clock.after(ANSWER_MS, () => settle('it gave no answer.'))
    const failure = await answer
    timer.cancel()
    return failure
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  } finally {
    awaited = undefined
  }
}
