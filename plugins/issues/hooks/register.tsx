import { atom, read, update } from 'claude-code'
import type {
  ElementTable,
  EngineInterface,
  PluginOptions,
  Register,
  RenderChildren,
  SessionLoadInput,
  SettingsSource,
  Timer,
} from 'claude-code'

import type {
  BranchState,
  ConfirmTarget,
  Issue,
  Label,
  MergeRequest,
  MergeRequestFilter,
  MergeRequestPages,
  ModelKey,
  Pipeline,
  PipelineState,
  Roles,
  Snapshot,
  TrackerName,
} from '../types'
import { DEFAULT_ROLES, PAGE_SIZE, resolveConfig, resolveDriver, wordOf } from './drivers'
import type { Config, Driver, Run } from './drivers'
import { align, changesBranch, describe, pull, readBranch, switchToDefault } from './git'
import type { Tone } from './git'
import { CHOICES, DEFAULT_MODELS, DEFAULT_RETRO_MODEL, SESSION, hearRow, switchModel } from './model'
import { FORK_MS, RETRO_COMMAND, SKILLS, findSkillsDir, forkArgv, readForkEnd, sessionIdOf } from './retro'
import { drawToolbar, followFocus, runExclusively } from './toolbar'
import type { ToolbarButton } from './toolbar'

const PANE = 'issues'
const AMBER = '#f0b35a'
const NEW_ROW = '#1c1a14'
const GREY = '#888888'
const STALE_MS = 60_000
const RULE_WIDTH = 400 // wider than any pane
// Generous colors, as the issue asked: the indicator must stand out at a glance.
const TONES: Record<Tone, string | undefined> = {
  dim: undefined,
  branch: '#c792ea',
  clean: '#c3e88d',
  warn: AMBER,
  bad: '#f07178',
}
// The labels the summary row counts, in its order.
const triageOf = (roles: Roles) => [roles.needsTriage, roles.readyForAgent, roles.readyForHuman]
// The next skill for an issue, from the first of its labels found here.
const actionsOf = (roles: Roles) =>
  [
    { label: roles.needsTriage, button: 'Triage', command: 'mattpocock-skills:triage', modelKey: 'triage' },
    { label: roles.readyForAgent, button: 'Implement', command: 'mattpocock-skills:implement', modelKey: 'implement' },
    { label: roles.wayfinderMap, button: 'Wayfind', command: 'mattpocock-skills:wayfinder', modelKey: 'wayfind' },
  ] as const
type CardAction = ReturnType<typeof actionsOf>[number]
// Matt Pocock's skills, which this plugin's new-issue leans on.
const SKILLS_PREFIX = `${SKILLS}:`
const NEW_ISSUE = 'new-issue'
const NEW_ISSUE_COMMAND = '/issues:new-issue'
const RETRO = 'retro'
const slash = (action: CardAction, number: number) => `/${action.command.split(':')[1]} #${number}`
// Each tracker's own words (GitHub's Actions stays in the UI: Action names the skill buttons); GitLab's before the first refresh.
const WORDS: Record<
  TrackerName,
  { title: string; noun: string; sigil: string; pipelines: string; pipelineNoun: string; pipelineSigil: string }
> = {
  github: {
    title: 'Pull requests',
    noun: 'pull requests',
    sigil: '#',
    pipelines: 'Actions',
    pipelineNoun: 'action runs',
    pipelineSigil: '',
  },
  gitlab: {
    title: 'Merge requests',
    noun: 'merge requests',
    sigil: '!',
    pipelines: 'Pipelines',
    pipelineNoun: 'pipelines',
    pipelineSigil: '#',
  },
}
const BLUE = '#82aaff'
const LIGHT_GREY = '#a0a0a0'
const PICKER_BG = '#1f2430'
const PICKER_HOVER_BG = '#46557a'
// Canceled and skipped are greys, as nothing went wrong in them.
const STATES: Record<PipelineState, { icon: string; color: string }> = {
  running: { icon: '◐', color: BLUE },
  waiting: { icon: '○', color: AMBER },
  passed: { icon: '✓', color: TONES.clean! },
  failed: { icon: '✗', color: TONES.bad! },
  canceled: { icon: '⊘', color: GREY },
  skipped: { icon: '»', color: LIGHT_GREY },
}
// What the merge's confirm row warns of; only a passed CI needs no word.
const CI_WARNINGS: Record<PipelineState, string | null> = {
  running: 'CI still running',
  waiting: 'CI still waiting',
  passed: null,
  failed: 'CI failed',
  canceled: 'CI canceled',
  skipped: 'CI skipped',
}
// The states still under way, which the tab label counts.
const isActive = (one: Pipeline) => one.state === 'running' || one.state === 'waiting'
const FILTERS: MergeRequestFilter[] = ['open', 'merged', 'closed']

const EMPTY: Snapshot = {
  project: '',
  issues: null,
  labels: [],
  newNumbers: [],
  at: 0,
  trigger: '',
  error: null,
  issuesError: null,
  mergeRequests: null,
  mergeRequestsError: null,
  pipelines: null,
  pipelinesError: null,
  roles: DEFAULT_ROLES,
  models: DEFAULT_MODELS,
  retroModel: DEFAULT_RETRO_MODEL,
  tracker: null,
  defaultBranch: null,
}
const snapshot = atom({ plugin: 'issues', key: 'snapshot' } as const, EMPTY, {
  shape: 'snapshot-9',
})
const filter = atom({ plugin: 'issues', key: 'filter' } as const, null)
const nextCheckAt = atom({ plugin: 'issues', key: 'nextCheckAt' } as const, 0)
const detected = atom({ plugin: 'issues', key: 'detected' } as const, [])
const confirming = atom({ plugin: 'issues', key: 'confirming' } as const, null)
const pickedModel = atom({ plugin: 'issues', key: 'pickedModel' } as const, null)
const branch = atom({ plugin: 'issues', key: 'branch' } as const, null)
const tab = atom({ plugin: 'issues', key: 'tab' } as const, 'issues')
const mergeRequestFilter = atom({ plugin: 'issues', key: 'mergeRequestFilter' } as const, 'open')
const pages = atom({ plugin: 'issues', key: 'pages' } as const, null)

// Never fetches, so it can run after every refresh and every git command of the agent.
const rereadBranch = async ($: EngineInterface) => {
  const { defaultBranch } = await read($, snapshot)
  const state = defaultBranch === null ? null : await readBranch(runIn($), defaultBranch)
  await update($, branch, () => state)
}

// Opens the one confirm row, or closes it with null; a pick never outlives its row.
const confirm = async ($: EngineInterface, target: ConfirmTarget | null) => {
  await update($, pickedModel, () => null)
  await update($, confirming, () => target)
}

const isIdle = async ($: EngineInterface) => (await $.session.info()).state?.status === 'idle'

// Closes the confirm row and answers whether Claude is idle, with a toast when not; shown names the refused work.
const closeAndCheckIdle = async ($: EngineInterface, shown: string) => {
  await confirm($, null)
  // $.command.run would queue until idle (a turn, or a prompt waiting mid-turn): refuse instead.
  const idle = await isIdle($)
  if (!idle) await $.ui.toast(`Claude is working: run ${shown} again when the turn ends.`)
  return idle
}

const runWhenIdle = async ($: EngineInterface, shown: string, work: () => Promise<void>) => {
  if (!(await closeAndCheckIdle($, shown))) return
  // one Action starts at a time: two would align, clear and switch the model over each other
  await runExclusively($, { key: shown, name: shown }, work)
}

// launch is its last step, once the session is cleared and on the model.
const runAction = ($: EngineInterface, shown: string, model: string, launch: () => Promise<unknown>) =>
  runWhenIdle($, shown, () => startAction($, shown, model, launch))

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err))

// Only the skill: a retro reads the conversation the other Actions clear.
const retroHere = ($: EngineInterface) =>
  runWhenIdle($, '/retro', async () => {
    try {
      await $.command.run({ command: RETRO_COMMAND })
    } catch (err) {
      await $.ui.toast(`/retro failed: ${messageOf(err)}`)
    }
  })

const startAction = async ($: EngineInterface, shown: string, model: string, launch: () => Promise<unknown>) => {
  const { defaultBranch } = await read($, snapshot)
  const refusal =
    defaultBranch === null
      ? `The default branch is not known yet: ${shown} not run.`
      : await align(runIn($), defaultBranch, shown)
  await rereadBranch($)
  if (refusal !== undefined) {
    await $.ui.toast(refusal)
    return
  }
  try {
    await $.command.run({ command: 'clear' })
    const failure = model === SESSION ? undefined : await switchModel($, model)
    if (failure !== undefined) {
      await $.ui.toast(`${shown} not run: /model ${model} failed: ${failure}`)
      return
    }
    await launch()
  } catch (err) {
    await $.ui.toast(`${shown} failed: ${messageOf(err)}`)
  }
}

// Reads the model before the row names it: the snapshot has none until a session's first refresh.
const askRetro = async ($: EngineInterface) => {
  const { retroModel } = await readConfig($)
  await update($, snapshot, prev => ({ ...prev, retroModel }))
  await confirm($, RETRO)
}

// Outlives a /clear, which keeps the module: one forked retro at a time.
let isForkRunning = false
// Longer than the default: the link is what the person waited for.
const FORK_TOAST = { timeoutMs: 20_000 }

// The retro in a copy of the session: this one gets no message and keeps its model.
const retroInFork = async ($: EngineInterface) => {
  if (!(await closeAndCheckIdle($, '/retro'))) return
  const { transcriptPath } = await $.session.info()
  const sessionId = sessionIdOf(transcriptPath)
  // a session with no message yet has the path, not the file
  if (sessionId === undefined || !(await $.fs.exists(transcriptPath))) {
    await $.ui.toast('This session has no transcript on this machine: nothing to fork.')
    return
  }
  if (isForkRunning) {
    await $.ui.toast('A forked retro is already running: wait for its toast.')
    return
  }
  isForkRunning = true
  const { retroModel: model } = await read($, snapshot)
  await $.ui.toast(`Retro started in a fork on ${model}: a toast will say how it ends.`)
  // not awaited: the press ends here, and the session stays usable
  void finishFork($, sessionId, model)
}

const finishFork = async ($: EngineInterface, sessionId: string, model: string) => {
  try {
    const run = runIn($)
    const { cli } = await driverOf($)
    const skillsDir = await findSkillsDir(run, await $.session.cwd())
    const end = readForkEnd(
      await $.process.run(forkArgv({ sessionId, model, cli, skillsDir }), { timeoutMs: FORK_MS, stdin: '' }),
    )
    if ('reason' in end) {
      await $.ui.toast(`Retro published no issue: ${end.reason}`, FORK_TOAST)
      return
    }
    await $.ui.toast(`Retro published ${end.issue}`, FORK_TOAST)
    void refresh($, 'after a retro')
  } catch (err) {
    await $.ui.toast(`Retro failed: ${messageOf(err)}`, FORK_TOAST)
    // it may have published before it broke
    void refresh($, 'after a retro')
  } finally {
    isForkRunning = false
  }
}

// Fills instead of running: only the person can add the idea, and the Enter is theirs.
const prepareNewIssue = async ($: EngineInterface) => {
  // read this late, so what was typed while the Action started is kept; /clear leaves the draft in the box
  const { text } = await $.prompt.read()
  const idea = text.startsWith(NEW_ISSUE_COMMAND) ? text.slice(NEW_ISSUE_COMMAND.length).trimStart() : text
  const { isFilled } = await $.prompt.fill({ text: `${NEW_ISSUE_COMMAND} ${idea}` })
  if (!isFilled) await $.ui.toast(`The prompt box took no text: type ${NEW_ISSUE_COMMAND} <idea>.`)
}

const runOnDefault = async ($: EngineInterface, operation: (run: Run, defaultBranch: string) => Promise<string>) => {
  const { defaultBranch } = await read($, snapshot)
  if (defaultBranch === null) return
  const outcome = await operation(runIn($), defaultBranch)
  await rereadBranch($)
  await $.ui.toast(outcome)
}

const switchBranch = async ($: EngineInterface) => {
  // a switch would change the files under the agent's feet
  if (!(await isIdle($))) await $.ui.toast('Claude is working: switch again when the turn ends.')
  else await runOnDefault($, switchToDefault)
}

// The options the module loaded with, under those read again at each refresh.
let loaded: PluginOptions = {}
// The driver of the last refresh, which recognizes the agent's issue commands.
let current: Driver | undefined

// The drivers run their CLIs through this, never through $ itself.
const runIn =
  ($: EngineInterface): Run =>
  argv =>
    $.process.run(argv, { timeoutMs: 60_000 })

// Lowest precedence first, as Claude merges them.
const SOURCES: SettingsSource[] = ['user', 'project', 'local', 'flag', 'policy']

// Read at each refresh so a change needs no restart, and by source: the engine's merge drops the project files' pluginConfigs.
const readConfig = async ($: EngineInterface): Promise<Config> => {
  let sources: unknown[] = []
  try {
    sources = await Promise.all(SOURCES.map(async source => (await $.settings.read({ source })).pluginConfigs))
  } catch {
    // unreadable settings: the options the module loaded with stand
  }
  return resolveConfig(sources, loaded)
}

// The last refresh's driver, or the one it would use before any.
const driverOf = async ($: EngineInterface) => current ?? (await resolveDriver((await readConfig($)).tracker, runIn($)))

const fetchOnce = async ($: EngineInterface, trigger: string) => {
  const at = await $.clock.now()
  const { tracker, roles, models, retroModel } = await readConfig($)
  const run = runIn($)
  const driver = await resolveDriver(tracker, run)
  current = driver
  try {
    const { project, defaultBranch, issues: got, mergeRequests: open, pipelines } = await driver.fetch(run)
    const { tracker: before } = await read($, snapshot)
    await update($, snapshot, prev => {
      // another tracker's lists are no baseline for "new", nor worth showing beside an error
      const same = prev.tracker === driver.name
      const known = same && prev.issues && new Set(prev.issues.map(one => one.number))
      // a failed source keeps its last good list as the baseline, but its tab shows the error
      const issues = got.ok
        ? {
            issues: got.value.issues,
            labels: got.value.labels,
            newNumbers: known ? got.value.issues.filter(one => !known.has(one.number)).map(one => one.number) : [],
            issuesError: null,
          }
        : same
          ? { issues: prev.issues, labels: prev.labels, newNumbers: prev.newNumbers, issuesError: got.error }
          : { issues: null, labels: [], newNumbers: [], issuesError: got.error }
      return {
        ...issues,
        project,
        mergeRequests: open.ok ? open.value : same ? prev.mergeRequests : null,
        mergeRequestsError: open.ok ? null : open.error,
        pipelines: pipelines.ok ? pipelines.value : same ? prev.pipelines : null,
        pipelinesError: pipelines.ok ? null : pipelines.error,
        at,
        trigger,
        error: null,
        roles,
        models,
        retroModel,
        tracker: driver.name,
        defaultBranch,
      }
    })
    // pages loaded from another tracker are not this one's, and a paged filter without pages would load forever
    if (before !== driver.name) {
      await update($, pages, () => null)
      await update($, mergeRequestFilter, () => 'open')
    }
  } catch (err) {
    // The last good lists stay as the baseline for "new", but the pane shows the error.
    await update($, snapshot, prev => ({
      ...prev,
      at,
      trigger,
      error: wordOf(err, driver.cli),
      roles,
      models,
      retroModel,
    }))
  }
  // a failed fetch keeps the last known default branch
  await rereadBranch($)
}

// Only the newest page load writes, so a filter pressed again never shows an older answer.
let pageRequest = 0

// Page 1 starts the list again; a later page appends, and a failure keeps what was loaded.
const loadPage = async ($: EngineInterface, filter: MergeRequestPages['filter'], page: number) => {
  const request = ++pageRequest
  await update($, pages, prev =>
    page === 1 || prev?.filter !== filter
      ? { filter, items: [], hasMore: false, isLoading: true, error: null }
      : { ...prev, isLoading: true, error: null },
  )
  const run = runIn($)
  const driver = await driverOf($)
  let done: (prev: MergeRequestPages) => MergeRequestPages
  try {
    const got = await driver.fetchPage(run, filter, page)
    done = prev => ({ ...prev, items: [...prev.items, ...got.items], hasMore: got.hasMore, isLoading: false })
  } catch (err) {
    const error = wordOf(err, driver.cli)
    done = prev => ({ ...prev, isLoading: false, error })
  }
  if (request === pageRequest) await update($, pages, prev => prev && done(prev))
}

// open is already fetched by every refresh; merged and closed load their first page again at each press.
const pickFilter = async ($: EngineInterface, picked: MergeRequestFilter) => {
  await update($, mergeRequestFilter, () => picked)
  if (picked !== 'open') await loadPage($, picked, 1)
}

// WCAG relative luminance of a #rrggbb color.
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

// Black or white, whichever contrasts more with the background.
const ink = (hex: string) => {
  const l = luminance(hex)
  return (l + 0.05) / 0.05 >= 1.05 / (l + 0.05) ? '#000000' : '#ffffff'
}

// The color mixed halfway with white: the value part of a scoped label.
const lighter = (hex: string) =>
  '#' +
  [1, 3, 5]
    .map(i =>
      Math.round((parseInt(hex.slice(i, i + 2), 16) + 255) / 2)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`

const ago = (ms: number) => {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return 'today'
  const days = Math.floor(hours / 24)
  if (days < 7) return plural(days, 'day')
  if (days < 30) return plural(Math.floor(days / 7), 'week')
  if (days < 365) return plural(Math.floor(days / 30), 'month')
  return plural(Math.floor(days / 365), 'year')
}

// A row's compact age: 5m, 3h, 2d, 3mo, 1y.
const age = (ms: number) => {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d`
  return days < 365 ? `${Math.floor(days / 30)}mo` : `${Math.floor(days / 365)}y`
}

const colorOf = (labels: Label[], name: string) => {
  const color = labels.find(one => one.name === name)?.color ?? ''
  return /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : GREY
}

// The branch indicator, one Text of colored pieces; the Nerd Font glyph only on the terminal.
const indicator = (Text: ElementTable['Text'], state: BranchState, surface: string) => (
  <Text>
    {describe(state, surface === 'terminal' ? '\ue0a0' : '⎇').map(piece => (
      <Text color={TONES[piece.tone]} dimColor={piece.tone === 'dim'} bold={piece.tone !== 'dim'}>
        {piece.text}
      </Text>
    ))}
  </Text>
)

// At most one refresh runs; triggers that arrive meanwhile queue one more.
let isRunning = false
let queued: string | undefined
// Set by the Refresh button: the refresh under way also reloads the merged or closed list, when on screen.
let reloadsList = false

const refreshOnce = async ($: EngineInterface, trigger: string) => {
  await fetchOnce($, trigger)
  if (!reloadsList) return
  const { error } = await read($, snapshot)
  // a failure leaves the reload to the queued refresh, when there is one
  if (error !== null && queued !== undefined) return
  reloadsList = false
  const shown = await read($, mergeRequestFilter)
  if (error === null && shown !== 'open' && (await read($, tab)) === 'mergeRequests') await loadPage($, shown, 1)
}

const refresh = async ($: EngineInterface, trigger: string) => {
  if (isRunning) {
    queued = trigger
    return
  }
  isRunning = true
  try {
    await refreshOnce($, trigger)
    while (queued !== undefined) {
      const again = queued
      queued = undefined
      await refreshOnce($, again)
    }
  } finally {
    isRunning = false
  }
}

// The merges under way, by page: a number alone repeats across trackers.
const merging = new Set<string>()

// Not an Action: it leaves the session and the clone alone, so it neither waits for Claude nor takes the lock.
const mergeNow = async ($: EngineInterface, one: MergeRequest, sigil: string) => {
  const name = `${sigil}${one.number}`
  // claimed before any await, so a second press never sends a second merge
  const isUnderWay = merging.has(one.url)
  merging.add(one.url)
  await confirm($, null)
  if (isUnderWay) {
    await $.ui.toast(`${name} is already being merged.`)
    return
  }
  let outcome = `Merged ${name} ${one.title}`
  try {
    await (await driverOf($)).merge(runIn($), one)
  } catch (err) {
    outcome = `Merge of ${name} failed: ${messageOf(err)}`
  } finally {
    merging.delete(one.url)
  }
  await $.ui.toast(outcome)
  await refresh($, 'after a merge')
}

// The toolbar, in its order: a new button is one more entry here.
const toolbarOf = ($: EngineInterface, hasSkills: boolean, hasRetro: boolean): readonly ToolbarButton[] => [
  {
    key: 'refresh',
    icon: { terminal: '\uf021', other: '↻' },
    tooltip: () => 'Refresh',
    isShown: () => true,
    isExclusive: false,
    run: async () => {
      reloadsList = true
      await refresh($, 'on request')
    },
  },
  {
    key: 'switch',
    icon: { terminal: '\uf015', other: '⌂' },
    tooltip: defaultBranch => `Switch to ${defaultBranch}`,
    isShown: state => state !== null && state.branch !== state.defaultBranch,
    isExclusive: true,
    run: () => switchBranch($),
  },
  {
    key: 'pull',
    icon: { terminal: '\uf019', other: '⇣' },
    tooltip: defaultBranch => `Pull ${defaultBranch}`,
    isShown: state => state !== null,
    isExclusive: true,
    run: () => runOnDefault($, pull),
  },
  {
    key: NEW_ISSUE,
    icon: { terminal: '\uf067', other: '+' },
    tooltip: () => 'New issue',
    isShown: () => hasSkills,
    // only opens the confirm row: the Action behind it takes the lock
    isExclusive: false,
    run: () => confirm($, NEW_ISSUE),
  },
  {
    key: RETRO,
    icon: { terminal: '\uf1da', other: '↶' },
    tooltip: () => 'Retro',
    isShown: () => hasRetro,
    isExclusive: false,
    run: () => askRetro($),
  },
]

// The one periodic check: a session swap restarts it, so each /clear never adds one.
let ticker: Timer | undefined

// Writes through $, so nextCheckAt lands in the session bound now, the one the pane reads.
const startChecks = async ($: EngineInterface, everyMs: number, trigger: string) => {
  const planNext = async () => {
    const now = await $.clock.now()
    await update($, nextCheckAt, () => now + everyMs)
  }
  // swapped before any await, so two overlapping starts never leave two timers
  ticker?.cancel()
  ticker = $.clock.every(everyMs, () => {
    void planNext()
    void refresh($, 'timed check')
  })
  await planNext()
  void refresh($, trigger)
}

// A cleared conversation is a new session with no rows; a resume, branch or rewind names one.
const swapTrigger = (e: SessionLoadInput) =>
  e.id === undefined && e.messages?.length === 0 ? 'after clear' : 'after session swap'

export const register: Register = (on, options) => {
  loaded = options
  const everyMs = Math.max(1, Number(options.refreshMinutes) || 10) * 60_000

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'issues',
      description: 'Open or close the pane of open issues',
    })
    await startChecks($, everyMs, 'at session start')

    return next(e)
  })

  // No session.start follows a swap, and the new session's state starts empty.
  on('session.load', async ($, e, next) => {
    const swapped = await next(e)
    if (swapped.id !== undefined) await startChecks($, everyMs, swapTrigger(e))
    return swapped
  })

  on('command.run', { command: 'issues' }, async $ => {
    if ((await $.ui.panes()).some(pane => pane.id === PANE)) {
      await $.ui.close({ id: PANE })
      return { text: 'Issues pane closed.' }
    }
    await $.ui.open({ id: PANE, title: 'Issues', columns: 72 })
    return { text: 'Issues pane opened.' }
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny !== undefined) return ran
    const driver = await driverOf($)
    const hit = driver.recognize(e.command)
    if (hit !== undefined) {
      await update($, detected, seen => [...seen, { id: e.tool_use_id, cli: hit.cli }].slice(-50))
      void refresh($, hit.trigger)
    }
    // the indicator follows where the agent works, without a fetch or an issue refetch
    if (changesBranch(e.command)) void rereadBranch($)

    return ran
  })

  on('session.append', { door: 'command' }, async (_, e, next) => {
    const kept = await next(e)
    hearRow(e.message)
    return kept
  })

  on('prompt.submit', ($, e, next) => {
    // Checked in the background: the prompt never waits on it.
    void (async () => {
      const { at } = await read($, snapshot)
      if (!isRunning && (await $.clock.now()) - at > STALE_MS) await refresh($, 'on prompt')
    })()

    return next(e)
  })

  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const row = await next(e)
    if (e.props.tool !== 'Bash') return row
    const hit = (await read($, detected)).find(one => one.id === e.props.tool_use_id)
    if (!hit) return row
    const { Box, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        {row}
        <Text color={AMBER} dimColor>
          {`⎿ issues: pane refreshed (${hit.cli} command detected)`}
        </Text>
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const snap = await read($, snapshot)
    const state = await read($, branch)
    const title = <Text bold>issues</Text>
    const where = state && indicator(Text, state, e.surface)

    const error = snap.error ?? snap.issuesError
    if (error !== null)
      return (
        <Box gap={3}>
          {title}
          <Text color="error">{error}</Text>
          {where}
        </Box>
      )
    if (snap.issues === null)
      return (
        <Box gap={3}>
          {title}
          <Text dimColor>loading…</Text>
          {where}
        </Box>
      )
    const issues = snap.issues
    const triage = triageOf(snap.roles).flatMap(name => {
      const label = snap.labels.find(one => one.name === name)
      const count = issues.filter(one => one.labels.includes(name)).length
      return label || count > 0 ? [{ name, count, color: colorOf(snap.labels, name) }] : []
    })

    return (
      <Box gap={3}>
        {title}
        <Text dimColor>{issues.length} open</Text>
        {triage.map(one => (
          <Box gap={1}>
            <Text color={one.color}>■</Text>
            <Text dimColor>
              {one.count} {one.name}
            </Text>
          </Box>
        ))}
        {where}
      </Box>
    )
  })

  // hover follows the pointer alone: this shows the toolbar's tooltip for the keyboard too
  on('ui.focus', { requestId: PANE }, async ($, e, next) => {
    const moved = await next(e)
    if (moved.deny === undefined) await followFocus($, e.element)
    return moved
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Link, Select, Text } = $.ui.resolve(e)
    const snap = await read($, snapshot)
    const selected = await read($, filter)
    const selectedTab = await read($, tab)
    const mrFilter = await read($, mergeRequestFilter)
    const loaded = await read($, pages)
    const words = WORDS[snap.tracker ?? 'gitlab']
    const nextAt = await read($, nextCheckAt)
    const now = await $.clock.now()
    const confirmingTarget = await read($, confirming)
    const picked = await read($, pickedModel)
    const state = await read($, branch)
    const commands = new Set((await $.command.list()).map(one => one.name))
    const hasSkills = [...commands].some(name => name.startsWith(SKILLS_PREFIX))
    const hasRetro = commands.has(RETRO_COMMAND)
    const isTerminal = e.surface === 'terminal'
    // A rule that never wraps: a line wider than any pane, clipped by its one-row box.
    const rule = (
      <Box height={1} overflow="hidden">
        <Box width={RULE_WIDTH} flexShrink={0}>
          <Text dimColor wrap="clip">
            {'─'.repeat(RULE_WIDTH)}
          </Text>
        </Box>
      </Box>
    )

    // The one chip, for rows and filters; a scoped label a::b gets two tones.
    // Text only, so it fits in a Button (Desktop refuses a Box there).
    // framed: on Desktop a row chip sits in a colored Box that already paints the first tone.
    const chipText = (name: string, count?: number, framed = false) => {
      const color = colorOf(snap.labels, name)
      const suffix = count === undefined ? '' : ` ${count}`
      const cut = name.lastIndexOf('::')
      const parts: [string, string][] =
        cut < 0
          ? [[name + suffix, color]]
          : [
              [name.slice(0, cut), color],
              [name.slice(cut + 2) + suffix, lighter(color)],
            ]
      return (
        <Text>
          {isTerminal && <Text color={color}>▐</Text>}
          {parts.map(([text, bg], i) => (
            <Text backgroundColor={framed && i === 0 ? undefined : bg} color={ink(bg)} bold size="footnote">
              {framed ? text : ` ${text} `}
            </Text>
          ))}
          {isTerminal && <Text color={parts[parts.length - 1]![1]}>▌</Text>}
        </Text>
      )
    }
    const chip = (name: string) => {
      const color = colorOf(snap.labels, name)
      return isTerminal ? (
        <Box flexShrink={0}>{chipText(name)}</Box>
      ) : (
        <Box flexShrink={0} paddingX="xs" paddingY={0} borderStyle="round" borderColor={color} backgroundColor={color}>
          {chipText(name, undefined, true)}
        </Box>
      )
    }

    const toolbar = await drawToolbar($, { Box, Button, Text }, toolbarOf($, hasSkills, hasRetro), state, {
      surface: e.surface,
      isFocused: e.props.isFocused,
    })
    const askRow = (target: ConfirmTarget, controls: RenderChildren) => (
      <Box flexWrap="wrap" justifyContent="flex-end" alignItems="flex-start" columnGap={1}>
        {controls}
        <Button key={`cancel:${target}`} onPress={() => confirm($, null)}>
          <Text>Cancel</Text>
        </Button>
      </Box>
    )
    // One row for every Action that clears, so a card's and the toolbar's ask in the same words.
    const confirmRow = (
      target: ConfirmTarget,
      button: string,
      modelKey: ModelKey,
      run: (model: string) => Promise<void>,
    ) => {
      const { isOffered, ...preselected } = snap.models
      const model = isOffered ? (picked ?? preselected[modelKey]) : SESSION
      return askRow(target, [
        isOffered && (
          // Select has no color props, so this Box paints it, its open menu too; hover needs the key.
          <Box key={`picker:${target}`} backgroundColor={PICKER_BG} hover={{ backgroundColor: PICKER_HOVER_BG }}>
            <Text color={BLUE}>{'[ '}</Text>
            <Select
              key={`model:${target}`}
              label="Model"
              value={model}
              options={[...new Set([...CHOICES, ...Object.values(preselected)])].map(value => ({ value }))}
              onSelect={value => update($, pickedModel, () => value)}
            />
            <Text color={BLUE}>{' ]'}</Text>
          </Box>
        ),
        <Button key={`run:${target}`} variant="primary" onPress={() => run(model)}>
          <Text>{`Clear and ${button.toLowerCase()}`}</Text>
        </Button>,
      ])
    }
    // Retro clears nothing and has no picker: its model matters to the fork alone, which names it.
    const retroRow = () =>
      askRow(RETRO, [
        <Button key={`run:${RETRO}`} variant="primary" onPress={() => retroHere($)}>
          <Text>Retro in this session</Text>
        </Button>,
        <Button key={`fork:${RETRO}`} onPress={() => retroInFork($)}>
          <Text>{`Retro in a fork on ${snap.retroModel}`}</Text>
        </Button>,
      ])
    const header = (
      <Box flexDirection="column">
        <Box flexWrap="wrap" justifyContent="space-between" columnGap={2}>
          {snap.project !== '' && <Text bold>{snap.project}</Text>}
          <Text dimColor>{snap.at === 0 ? 'loading…' : `refreshed ${ago(now - snap.at)} · ${snap.trigger}`}</Text>
        </Box>
        {state && indicator(Text, state, e.surface)}
        {toolbar}
        {hasSkills &&
          confirmingTarget === NEW_ISSUE &&
          confirmRow(NEW_ISSUE, 'New issue', 'newIssue', model =>
            runAction($, NEW_ISSUE_COMMAND, model, () => prepareNewIssue($)),
          )}
        {hasRetro && confirmingTarget === RETRO && retroRow()}
      </Box>
    )
    const footer = (
      <Box flexWrap="wrap" justifyContent="space-between" columnGap={2}>
        <Text dimColor>/issues opens and closes the pane</Text>
        <Text dimColor>next check in {Math.max(0, Math.ceil((nextAt - now) / 60_000))} min</Text>
      </Box>
    )
    const frame = (body: RenderChildren) => (
      <Box flexDirection="column">
        {header}
        {rule}
        {body}
        {rule}
        {footer}
      </Box>
    )

    // A failure that leaves no project: no tab can show anything.
    if (snap.error !== null) return frame(<Text color="error">{snap.error}</Text>)

    // Inverted when selected, so tabs and filters read like the label filter's all.
    const choice = (key: string, label: string, isSelected: boolean, onPress: () => unknown) => (
      <Button key={key} plain onPress={onPress}>
        {isSelected ? <Text inverse bold>{` ${label} `}</Text> : <Text dimColor>{label}</Text>}
      </Button>
    )
    // A failing source's tab says so with !, in place of a count; an empty count shows the title alone.
    const tabLabel = (title: string, error: string | null, count: string) =>
      error !== null ? `${title} !` : count === '' ? title : `${title} ${count}`
    const countOf = (list: unknown[] | null) => (list === null ? '' : String(list.length))
    // Pipelines count only those under way, and show no count when none are.
    const active = (snap.pipelines ?? []).filter(isActive).length
    const pipelinesLabel = tabLabel(words.pipelines, snap.pipelinesError, active === 0 ? '' : `● ${active}`)
    const tabs = (
      <Box flexWrap="wrap" columnGap={1}>
        {choice(
          'tab:issues',
          tabLabel('Issues', snap.issuesError, countOf(snap.issues)),
          selectedTab === 'issues',
          () => update($, tab, () => 'issues'),
        )}
        <Text dimColor>·</Text>
        {choice(
          'tab:mergeRequests',
          tabLabel(words.title, snap.mergeRequestsError, countOf(snap.mergeRequests)),
          selectedTab === 'mergeRequests',
          () => update($, tab, () => 'mergeRequests'),
        )}
        <Text dimColor>·</Text>
        {choice('tab:pipelines', pipelinesLabel, selectedTab === 'pipelines', () => update($, tab, () => 'pipelines'))}
      </Box>
    )
    const withTabs = (body: RenderChildren) =>
      frame(
        <Box flexDirection="column">
          {tabs}
          {body}
        </Box>,
      )
    // other surfaces scroll the whole tree, and Desktop's older engine refuses the prop
    const list = (rows: RenderChildren) => (
      <Box flexDirection="column" overflowY={e.surface === 'terminal' ? 'scroll' : undefined}>
        {rows}
      </Box>
    )
    // ↗, number and title in one Link, so any of them opens the merge request.
    const mergeRequestLink = (one: MergeRequest, color: string, title?: string) => (
      <Link href={one.url}>
        <Text color={color} bold>{`↗ ${words.sigil}${one.number}`}</Text>
        {title !== undefined && <Text bold>{` ${title}`}</Text>}
      </Link>
    )
    const badge = (text: string, color: string) => (
      <Box flexShrink={0}>
        <Text color={color} bold>{`[${text}]`}</Text>
      </Box>
    )
    const mergeRequestCard = (one: MergeRequest) => {
      const target = `mr:${one.number}` as const
      const warning = one.ci && CI_WARNINGS[one.ci]
      return (
        <Box flexDirection="column" borderStyle="round" borderColor={GREY} borderDimColor paddingX={1}>
          <Box gap={1}>
            {one.ci !== null && (
              <Box flexShrink={0}>
                <Text color={STATES[one.ci].color} bold>
                  {STATES[one.ci].icon}
                </Text>
              </Box>
            )}
            <Box flexGrow={1} flexShrink={1}>
              <Text wrap="wrap">{mergeRequestLink(one, AMBER, one.title)}</Text>
            </Box>
            {one.draft && badge('draft', GREY)}
            {one.conflicts && badge('conflicts', TONES.bad!)}
            {one.canMerge && confirmingTarget !== target && (
              <Button key={`merge:${one.number}`} variant="primary" onPress={() => confirm($, target)}>
                <Text>Merge</Text>
              </Button>
            )}
          </Box>
          {one.canMerge &&
            confirmingTarget === target &&
            askRow(target, [
              warning && <Text color={AMBER}>{warning}</Text>,
              <Button key={`run:${target}`} variant="primary" onPress={() => mergeNow($, one, words.sigil)}>
                <Text>{`Merge ${words.sigil}${one.number}`}</Text>
              </Button>,
            ])}
          <Box flexWrap="wrap" justifyContent="space-between" columnGap={2}>
            <Box flexWrap="wrap" columnGap={1} flexShrink={1}>
              <Text color={TONES.branch}>{one.sourceBranch}</Text>
              {one.author !== '' && <Text dimColor>{`@${one.author}`}</Text>}
              {one.issue !== null && <Text color={AMBER}>{`#${one.issue}`}</Text>}
            </Box>
            <Box flexShrink={0}>
              <Text dimColor>{age(now - Date.parse(one.updatedAt))}</Text>
            </Box>
          </Box>
        </Box>
      )
    }

    // ↗ and the id in one Link, so either opens the pipeline; its branch opens the open merge request from it, if any.
    const pipelineCard = (one: Pipeline) => {
      const look = STATES[one.state]
      const from = snap.mergeRequests?.find(mr => mr.sourceBranch === one.branch)
      const branchText = <Text color={TONES.branch}>{one.branch}</Text>
      return (
        <Box flexDirection="column" borderStyle="round" borderColor={GREY} borderDimColor paddingX={1}>
          <Box gap={1}>
            <Box flexShrink={0} gap={1}>
              <Text color={look.color} bold>{`${look.icon} ${one.state}`}</Text>
              {one.trackerState !== null && <Text dimColor>{one.trackerState}</Text>}
            </Box>
            <Box flexShrink={0}>
              <Link href={one.url}>
                <Text color={AMBER} bold>{`↗ ${words.pipelineSigil}${one.id}`}</Text>
              </Link>
            </Box>
            {one.workflow !== null && (
              <Box flexGrow={1} flexShrink={1}>
                <Text bold wrap="wrap">
                  {one.workflow}
                </Text>
              </Box>
            )}
          </Box>
          {one.commit !== null && <Text wrap="wrap">{one.commit}</Text>}
          <Box flexWrap="wrap" justifyContent="space-between" columnGap={2}>
            <Box flexShrink={1}>{from ? <Link href={from.url}>{branchText}</Link> : branchText}</Box>
            <Box flexShrink={0}>
              <Text dimColor>{age(now - Date.parse(one.updatedAt))}</Text>
            </Box>
          </Box>
        </Box>
      )
    }

    if (selectedTab === 'pipelines') {
      const pipelines = snap.pipelines
      return withTabs(
        snap.pipelinesError !== null ? (
          <Text color="error">{snap.pipelinesError}</Text>
        ) : pipelines === null ? (
          <Text dimColor>{`Loading ${words.pipelineNoun}…`}</Text>
        ) : (
          list(
            pipelines.length === 0 ? <Text dimColor>{`No ${words.pipelineNoun}.`}</Text> : pipelines.map(pipelineCard),
          )
        ),
      )
    }

    if (selectedTab === 'mergeRequests') {
      const filters = (
        <Box flexWrap="wrap" columnGap={1}>
          {FILTERS.map(one => choice(`mr:${one}`, one, mrFilter === one, () => pickFilter($, one)))}
        </Box>
      )
      const empty = <Text dimColor>{`No ${mrFilter} ${words.noun}.`}</Text>
      if (mrFilter === 'open') {
        const open = snap.mergeRequests
        return withTabs(
          <Box flexDirection="column">
            {filters}
            {snap.mergeRequestsError !== null ? (
              <Text color="error">{snap.mergeRequestsError}</Text>
            ) : open === null ? (
              <Text dimColor>{`Loading open ${words.noun}…`}</Text>
            ) : (
              list(open.length === 0 ? empty : open.map(mergeRequestCard))
            )}
          </Box>,
        )
      }
      // a page still loading for the other filter is not this one's
      const own = loaded?.filter === mrFilter ? loaded : null
      return withTabs(
        <Box flexDirection="column">
          {filters}
          {list(
            <Box flexDirection="column">
              {own !== null && own.items.length === 0 && !own.isLoading && own.error === null && empty}
              {own !== null && own.items.map(mergeRequestCard)}
              {(own === null || own.isLoading) && <Text dimColor>{`Loading ${mrFilter} ${words.noun}…`}</Text>}
              {own !== null && own.error !== null && <Text color="error">{own.error}</Text>}
              {own !== null && own.hasMore && !own.isLoading && (
                <Button
                  key="more"
                  onPress={() => loadPage($, own.filter, Math.floor(own.items.length / PAGE_SIZE) + 1)}
                >
                  <Text>Show more</Text>
                </Button>
              )}
            </Box>,
          )}
        </Box>,
      )
    }

    if (snap.issuesError !== null) return withTabs(<Text color="error">{snap.issuesError}</Text>)
    if (snap.issues === null) return withTabs(<Text dimColor>Loading open issues…</Text>)

    const issues = snap.issues
    const open = snap.mergeRequests ?? []
    const actions = actionsOf(snap.roles)
    const counts = new Map<string, number>()
    for (const one of issues) for (const name of one.labels) counts.set(name, (counts.get(name) ?? 0) + 1)
    if (selected !== null && !counts.has(selected)) counts.set(selected, 0)
    const filters = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    const shown = selected === null ? issues : issues.filter(one => one.labels.includes(selected))

    const filterBar = (
      <Box flexWrap="wrap" columnGap={1}>
        <Button key="filter-all" plain onPress={() => update($, filter, () => null)}>
          {selected === null ? (
            <Text inverse bold>{` all ${issues.length} `}</Text>
          ) : (
            <Text dimColor>{`all ${issues.length}`}</Text>
          )}
        </Button>
        {filters.map(([name, count]) => (
          <Button key={`label:${name}`} plain onPress={() => update($, filter, () => name)}>
            {selected === name ? (
              chipText(name, count)
            ) : (
              <Text>
                <Text color={colorOf(snap.labels, name)}>● </Text>
                <Text dimColor>{`${name} ${count}`}</Text>
              </Text>
            )}
          </Button>
        ))}
      </Box>
    )

    const card = (one: Issue) => {
      const isNew = snap.newNumbers.includes(one.number)
      const first = one.labels.map(name => actions.find(a => a.label === name)).find(a => a !== undefined)
      const action = first && commands.has(first.command) ? first : undefined
      const linked = open.find(mr => mr.issue === one.number)
      return (
        <Box
          flexDirection="column"
          borderStyle="round"
          borderColor={GREY}
          borderDimColor
          paddingX={1}
          backgroundColor={isNew ? NEW_ROW : undefined}
        >
          <Box gap={1}>
            <Text color={AMBER} bold>{`#${one.number}`}</Text>
            <Box flexGrow={1} flexShrink={1}>
              <Text bold wrap="wrap">
                {one.title}
              </Text>
            </Box>
            {linked && (
              <Box flexShrink={0}>
                <Text>{mergeRequestLink(linked, TONES.branch!)}</Text>
              </Box>
            )}
            {isNew && (
              <Text color={AMBER} dimColor>
                new
              </Text>
            )}
            {action && confirmingTarget !== one.number && (
              <Button key={`action:${one.number}`} variant="primary" onPress={() => confirm($, one.number)}>
                <Text>{`▶ ${action.button}`}</Text>
              </Button>
            )}
          </Box>
          {action &&
            confirmingTarget === one.number &&
            confirmRow(one.number, action.button, action.modelKey, model =>
              runAction($, slash(action, one.number), model, () =>
                $.command.run({ command: action.command, args: `#${one.number}` }),
              ),
            )}
          <Box flexWrap="wrap" justifyContent="space-between" columnGap={2}>
            <Box flexWrap="wrap" columnGap={1} flexShrink={1}>
              {one.labels.map(chip)}
            </Box>
            <Box flexShrink={0}>
              <Text dimColor>{age(now - Date.parse(one.updatedAt))}</Text>
            </Box>
          </Box>
        </Box>
      )
    }

    return withTabs(
      <Box flexDirection="column">
        {filterBar}
        {list(
          shown.length === 0 ? (
            <Text dimColor>{selected === null ? 'No open issues.' : 'No open issues with this label.'}</Text>
          ) : (
            shown.map(card)
          ),
        )}
      </Box>,
    )
  })
}
