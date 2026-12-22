import { expect, mock, test } from 'claude-code/testing'
import type { On, PromptFillResult, SessionInfo, SessionState, SettingsSource } from 'claude-code'
import type { TestBody } from 'claude-code/testing'

import type { MergeRequestFilter } from '../types'

const NOW = Date.parse('2026-12-21T12:00:00Z')
const HOUR = 3_600_000
const DAY = 24 * HOUR
const SURFACES = ['terminal', 'desktop'] as const
const TRACKERS = ['github', 'gitlab'] as const
type Tracker = (typeof TRACKERS)[number]
const AMBER = '#f0b35a'
const GREY = '#888888'

// The remote each tracker's tests run under, and the CLI its driver calls.
const REMOTE = {
  github: 'git@github.com:team/my-project.git',
  gitlab: 'https://gitlab.example.com/team/my-project.git',
}
const CLI = { github: 'gh', gitlab: 'glab' }
// The branch glyph each surface draws: a Nerd Font one on the terminal only.
const GLYPH: Record<(typeof SURFACES)[number], string> = { terminal: '\ue0a0', desktop: '⎇' }
// The indicator's whole text on a surface, e.g. onBranch('terminal', 'main [⇣3]').
const onBranch = (surface: (typeof SURFACES)[number], rest: string) => `on ${GLYPH[surface]} ${rest}`
// A toolbar button's label where a pointer can reveal its tooltip.
const TOOL_ICON = /^ [\uf021\uf015\uf019\uf067\uf1da↻⌂⇣+↶] $/
const exactly = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)

// A row chip's text: padded on the terminal, bare on Desktop where its Box paints the color.
const chipText = (surface: string, text: string) => (surface === 'terminal' ? ` ${text} ` : text)

type Mounted = { findAll: (query: { type: string; text: RegExp }) => Promise<{ props: Record<string, unknown> }[]> }
// The innermost Text showing exactly this: a chip's wrapping Text shows the same words.
const leaf = async (ui: Mounted, text: string) =>
  (await ui.findAll({ type: 'Text', text: new RegExp(`^${text}$`) })).at(-1)

const PANE = {
  plugin: 'issues',
  component: 'Pane',
  requestId: 'issues',
  props: {
    title: 'Issues',
    isFocused: false,
    bodyColumns: 70,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const BAND = {
  plugin: 'issues',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

const LABELS = [
  { name: 'bug', color: '#1f1f1f' },
  { name: 'enhancement', color: '#f0f0a0' },
  { name: 'needs-triage', color: '#e17d0f' },
  { name: 'ready-for-agent', color: '#428bca' },
  { name: 'ready-for-human', color: '#5cb85c' },
  { name: 'weight::2', color: '#6699cc' },
  { name: 'agent-ready', color: '#aa00aa' },
  { name: 'wayfinder:map', color: '#00aaaa' },
]

type Fixture = { number: number; title: string; labels: string[]; age: number }
const issue = (number: number, title: string, labels: string[], age: number): Fixture => ({
  number,
  title,
  labels,
  age,
})

const ISSUES = [
  issue(40, 'Crash when the config file is empty', ['bug', 'ready-for-agent', 'weight::2'], 2 * DAY),
  issue(37, 'Rename the settings command to config', ['enhancement', 'ready-for-human'], 3 * DAY),
  issue(35, 'Document the install script on Windows', ['needs-triage'], 8 * DAY),
]

// Each tracker's own JSON for the same issues and labels.
const asGitlab = (one: Fixture) => ({
  iid: one.number,
  title: one.title,
  labels: one.labels,
  updated_at: new Date(NOW - one.age).toISOString(),
})
const asGithub = (one: Fixture) => ({
  number: one.number,
  title: one.title,
  labels: one.labels.map(name => ({ id: `L_${name}`, name, description: '', color: colorOfFixture(name).slice(1) })),
  updatedAt: new Date(NOW - one.age).toISOString(),
})
const colorOfFixture = (name: string) => LABELS.find(one => one.name === name)?.color ?? '#000000'

type MrFixture = {
  number: number
  title: string
  branch: string
  author: string
  age: number
  state: MergeRequestFilter
  draft: boolean
  conflicts: boolean
  // the issues a GitHub pull request closes, in this repo and in another; GitLab reads the branch instead
  closes: number[]
  closesElsewhere: number[]
}
const mr = (number: number, title: string, branch: string, more: Partial<MrFixture> = {}): MrFixture => ({
  number,
  title,
  branch,
  author: 'ada',
  age: HOUR,
  state: 'open',
  draft: false,
  conflicts: false,
  closes: [],
  closesElsewhere: [],
  ...more,
})
// #12 closes #40 on both trackers; #14's branch names #37, which only GitLab reads, and on GitHub it closes another repo's #37.
const MERGE_REQUESTS = [
  mr(12, 'Handle the empty config file', '40-empty-config', { closes: [40], age: 3 * HOUR }),
  mr(13, 'Draft: rework the export', 'feature-x', { draft: true, conflicts: true, author: 'bob', age: DAY }),
  mr(14, 'Rename the settings command', '37-rename-settings', { age: 2 * DAY, closesElsewhere: [37] }),
]
const MR_URL = {
  github: (n: number) => `https://github.com/team/my-project/pull/${n}`,
  gitlab: (n: number) => `https://gitlab.example.com/team/my-project/-/merge_requests/${n}`,
}
const asGithubPr = (one: MrFixture) => ({
  number: one.number,
  title: one.title,
  url: MR_URL.github(one.number),
  isDraft: one.draft,
  mergeable: one.conflicts ? 'CONFLICTING' : 'MERGEABLE',
  headRefName: one.branch,
  author: { id: 'U_1', is_bot: false, login: one.author, name: '' },
  updatedAt: new Date(NOW - one.age).toISOString(),
  closingIssuesReferences: [
    ...one.closesElsewhere.map(number => ({
      id: `X_${number}`,
      number,
      url: `https://github.com/team/other/issues/${number}`,
    })),
    ...one.closes.map(number => ({
      id: `I_${number}`,
      number,
      url: `https://github.com/team/my-project/issues/${number}`,
    })),
  ],
})
const asGitlabMr = (one: MrFixture) => ({
  iid: one.number,
  title: one.title,
  web_url: MR_URL.gitlab(one.number),
  draft: one.draft,
  has_conflicts: one.conflicts,
  source_branch: one.branch,
  author: { id: 1, username: one.author },
  updated_at: new Date(NOW - one.age).toISOString(),
})
// n merge requests in one state, newest first.
const history = (state: MergeRequestFilter, n: number, from: number) =>
  Array.from({ length: n }, (_, i) =>
    mr(from + i, `${state} change ${from + i}`, `topic-${from + i}`, { state, age: (i + 1) * DAY }),
  )

// A pipeline as each tracker words its state: GitLab's status, GitHub's status and conclusion.
type PipelineFixture = {
  id: number
  branch: string
  age: number
  gitlab: string
  github: [status: string, conclusion: string]
  workflow: string
  commit: string
}
const pipeline = (
  id: number,
  branch: string,
  gitlab: string,
  github: [string, string],
  age: number,
): PipelineFixture => ({
  id,
  branch,
  age,
  gitlab,
  github,
  workflow: 'CI',
  commit: `Commit on ${branch}`,
})
// #901 runs on the source branch of the open #12; two are running or waiting.
const PIPELINES = [
  pipeline(901, '40-empty-config', 'running', ['in_progress', ''], HOUR),
  pipeline(900, 'main', 'success', ['completed', 'success'], 2 * HOUR),
  pipeline(899, 'feature-y', 'manual', ['waiting', ''], 3 * HOUR),
  pipeline(898, 'main', 'failed', ['completed', 'timed_out'], DAY),
]
const PIPELINE_URL = {
  github: (id: number) => `https://github.com/team/my-project/actions/runs/${id}`,
  gitlab: (id: number) => `https://gitlab.example.com/team/my-project/-/pipelines/${id}`,
}
const asGitlabPipeline = (one: PipelineFixture) => ({
  id: one.id,
  iid: one.id - 800,
  project_id: 1,
  sha: 'a1b2c3',
  ref: one.branch,
  status: one.gitlab,
  source: 'push',
  created_at: new Date(NOW - one.age - HOUR).toISOString(),
  updated_at: new Date(NOW - one.age).toISOString(),
  web_url: PIPELINE_URL.gitlab(one.id),
})
const asGithubRun = (one: PipelineFixture) => ({
  databaseId: one.id,
  status: one.github[0],
  conclusion: one.github[1],
  headBranch: one.branch,
  url: PIPELINE_URL.github(one.id),
  workflowName: one.workflow,
  displayTitle: one.commit,
  createdAt: new Date(NOW - one.age - HOUR).toISOString(),
  updatedAt: new Date(NOW - one.age).toISOString(),
})
// What gh run list or the GitLab pipelines endpoint answers: the first ones, as many as asked.
const pipelinesAnswer = (world: World, cli: string, argv: string[]) => {
  if (cli === 'gh') return world.pipelines.slice(0, Number(argv[argv.indexOf('--limit') + 1])).map(asGithubRun)
  const query = new URLSearchParams(String(argv[2]).split('?')[1])
  return world.pipelines.slice(0, Number(query.get('per_page') ?? 20)).map(asGitlabPipeline)
}

// The local clone as git answers it.
type Git = {
  // false outside a git repo
  repo: boolean
  branch: string
  // tracked changes in the working tree
  dirty: boolean
  // untracked files, which only a status without --untracked-files=no shows
  untracked: boolean
  // the local default branch against the remote-tracking one, as last fetched
  ahead: number
  behind: number
  // commits on the remote's default branch that the next fetch brings
  unfetched: number
  // the default branch is checked out in another worktree
  elsewhere: boolean
  // stderr of a refused git switch, when set
  switchFails?: string
  // resolves a held git fetch, when set
  hold?: Promise<void>
}

type World = {
  // the remote `git remote -v` answers; null when the folder has none
  remote: string | null
  // the default branch the tracker answers
  defaultBranch: string
  git: Git
  // every git argv run but `git remote -v`, without the leading git
  gitCalls: string[][]
  // git calls and commands run, in order: 'git fetch origin', '/clear'
  log: string[]
  // the pluginConfigs of .claude/settings.local.json
  pluginConfigs: Record<string, unknown>
  // those of the other settings files
  otherConfigs: Partial<Record<SettingsSource, Record<string, unknown>>>
  issues: Fixture[]
  // every state's, newest first
  mergeRequests: MrFixture[]
  // stderr of the issues call alone, of the merge requests call alone
  issuesFailure?: string
  mergeRequestsFailure?: string
  // every merge requests call's argv
  mergeRequestCalls: string[][]
  // newest first
  pipelines: PipelineFixture[]
  // stderr of the pipelines call alone
  pipelinesFailure?: string
  // every pipelines call's argv
  pipelineCalls: string[][]
  // stderr of a failing CLI, 'missing' when it cannot start, 'timeout' when it hangs
  failure?: string
  // resolves a held issues call, when set
  hold?: Promise<void>
  // the project call fails once this resolves, when set
  projectFailsAfter?: Promise<void>
  issueCalls: number
  // every tracker CLI argv run
  calls: string[][]
  // the commands $.command.list() answers
  commands: string[]
  status: SessionState['status']
  // the session's info cannot be read
  isInfoBroken?: boolean
  // the command whose run rejects, when set
  failing?: string
  // the session's model, and the saved default /model writes with it
  model: string
  defaultModel: string
  // what /model prints when it refuses, when set; '' when it prints nothing at all
  modelRefusal?: string
  // the draft in the prompt box
  draft: string
  // why no fill lands, when set
  fillRefusal?: PromptFillResult['refusal']
  // the session's transcript file; empty when it keeps none
  transcriptPath: SessionInfo['transcriptPath']
  // false before the first message is written to it
  hasTranscript: boolean
  // what `claude plugin list --json` answers
  plugins: unknown
  // the claude -p runs, and how the next one ends
  forks: { argv: string[]; timeoutMs?: number }[]
  forkEnds: { said: string; exitCode?: number; isError?: boolean } | { stderr: string } | { deny: string }
  // resolves a held claude -p, when set
  forkHold?: Promise<void>
}

const ok = (body: unknown) => ({
  value: {
    exitCode: 0,
    stdout: typeof body === 'string' ? body : JSON.stringify(body),
    stderr: '',
    isStdoutTruncated: false,
    isStderrTruncated: false,
  },
})
const failed = (stderr: string, exitCode = 1) => ({
  value: { exitCode, stdout: '', stderr, isStdoutTruncated: false, isStderrTruncated: false },
})

const NOT_A_REPO = 'fatal: not a git repository (or any of the parent directories): .git'

// git as the clone in world.git answers it, for the commands the mod runs.
const git = (world: World, args: string[]) => {
  const g = world.git
  const def = world.defaultBranch
  const said = args.join(' ')
  if (said === 'remote -v') {
    if (!g.repo) return failed(NOT_A_REPO, 128)
    if (world.remote === null) return ok('')
    return ok(`origin\t${world.remote} (fetch)\norigin\t${world.remote} (push)\n`)
  }
  world.gitCalls.push(args)
  world.log.push(`git ${said}`)
  if (!g.repo) return failed(NOT_A_REPO, 128)
  const diverged = g.ahead > 0 && g.behind > 0
  switch (said) {
    case 'rev-parse --abbrev-ref HEAD':
      return ok(`${g.branch}\n`)
    case 'status --porcelain --untracked-files=no':
      return ok(g.dirty ? ' M hooks/register.tsx\n' : '')
    // a status that counts untracked files would show them as changes
    case 'status --porcelain':
      return ok((g.dirty ? ' M hooks/register.tsx\n' : '') + (g.untracked ? '?? notes.md\n' : ''))
    case `rev-list --left-right --count ${def}...origin/${def}`:
      return ok(`${g.ahead}\t${g.behind}\n`)
    case 'fetch origin':
      g.behind += g.unfetched
      g.unfetched = 0
      return ok('')
    case `fetch origin ${def}:${def}`:
      if (g.branch === def || g.elsewhere)
        return failed(`fatal: refusing to fetch into branch 'refs/heads/${def}' checked out at '/repo'`, 128)
      if (diverged) return failed(` ! [rejected]        ${def}     -> ${def}  (non-fast-forward)`)
      g.behind = 0
      return ok('')
    case `merge --ff-only origin/${def}`:
      if (diverged) return failed('fatal: Not possible to fast-forward, aborting.', 128)
      g.behind = 0
      return ok('')
    case `switch ${def}`:
      if (g.elsewhere) return failed(`fatal: '${def}' is already used by worktree at '/repo-main'`, 128)
      if (g.switchFails !== undefined) return failed(g.switchFails, 128)
      g.branch = def
      return ok('')
    case 'worktree list --porcelain':
      return ok(
        `worktree /repo\nHEAD 1111111\nbranch refs/heads/${g.branch}\n\n` +
          (g.elsewhere ? `worktree /repo-main\nHEAD 2222222\nbranch refs/heads/${def}\n\n` : ''),
      )
  }
  expect(said, 'a git command the mock knows').toBe('')
  return failed('unknown')
}

// What gh pr list or the GitLab merge_requests endpoint answers for this argv.
const mergeRequestsAnswer = (world: World, cli: string, argv: string[]) => {
  if (cli === 'gh') {
    const flag = (name: string) => argv[argv.indexOf(name) + 1] ?? ''
    const state = flag('--state')
    const search = argv.includes('--search') ? flag('--search') : ''
    // gh's closed holds the merged ones too, unless the search says is:unmerged
    const states = state === 'closed' && !search.includes('is:unmerged') ? ['closed', 'merged'] : [state]
    const limit = Number(flag('--limit'))
    return world.mergeRequests
      .filter(one => states.includes(one.state))
      .slice(0, limit)
      .map(asGithubPr)
  }
  const query = new URLSearchParams(String(argv[2]).split('?')[1])
  const state = query.get('state') === 'opened' ? 'open' : query.get('state')
  const perPage = Number(query.get('per_page'))
  const page = Number(query.get('page') ?? 1)
  return world.mergeRequests
    .filter(one => one.state === state)
    .slice(perPage * (page - 1), perPage * page)
    .map(asGitlabMr)
}

const setup = async ($: Parameters<TestBody>[0], on: On, world: World) => {
  const clock = mock.clock(on, { now: NOW })
  const toolIds: string[] = []
  const runs: string[] = []
  const toasts: string[] = []
  on('command.register', () => ({ value: { command: 'issues' } }))
  on('command.list', () => ({
    value: world.commands.map(name => ({ name, description: '', source: 'plugin' as const })),
  }))
  // /model as the engine runs it: it resolves empty either way, and only its output row tells: a user row when it took, a notice when not.
  const runModel = async (model: string) => {
    const refusal = world.modelRefusal
    if (refusal === '') return
    if (refusal === undefined) world.model = world.defaultModel = model
    const said = refusal ?? `Set model to \`${model}\` and saved as your default for new sessions`
    for (const text of [
      `<command-name>/model</command-name>\n            <command-message>model</command-message>\n            <command-args>${model}</command-args>`,
      `<local-command-stdout>${said}</local-command-stdout>`,
    ])
      await $.session.append({
        message: {
          ...(refusal === undefined ? { type: 'user' } : { type: 'system', name: 'local_command' }),
          role: 'user',
          content: [{ type: 'text', text }],
        },
        door: 'command',
        origin: { kind: 'engine' },
        uuid: `row-${++rows}`,
      })
  }
  let rows = 0
  on('command.run', (_, e) => {
    // a throwing hook is skipped, the call goes unanswered, so $.command.run rejects
    if (e.command === world.failing) throw new Error(`${e.command} broke`)
    runs.push(`/${e.command} ${e.args}`.trim())
    world.log.push(`/${e.command} ${e.args}`.trim())
    // not awaited: the row can land after the run resolves
    if (e.command === 'model') void runModel(e.args)
    return { text: '' }
  })
  on('session.info', () => {
    // a throwing hook is skipped, so $.session.info rejects
    if (world.isInfoBroken) throw new Error('no info')
    return { value: { state: { status: world.status }, transcriptPath: world.transcriptPath } as SessionInfo }
  })
  // the engine's merge leaves out the pluginConfigs of the project's files: only a read of one source has them
  on('settings.read', (_, e) => ({
    value: { pluginConfigs: e.source === 'local' ? world.pluginConfigs : world.otherConfigs[e.source ?? 'user'] },
  }))
  on('session.cwd', () => ({ value: '/work/repo/packages/app' }))
  on('fs.exists', () => ({ value: world.hasTranscript }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('prompt.read', () => ({ value: { text: world.draft, cursor: world.draft.length } }))
  on('prompt.fill', (_, e) => {
    if (world.fillRefusal !== undefined) return { isFilled: false, refusal: world.fillRefusal }
    world.draft = e.text
    world.log.push(`fill ${e.text}`)
    return { isFilled: true }
  })
  on('ui.focus', { plugin: '*' }, () => ({}))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', (_, e) => {
    toolIds.push(e.tool_use_id)
    return { result: {} }
  })
  on('process.run', async (_, e) => {
    const argv = e.argv.map(String)
    const [cli, noun] = argv
    if (cli === 'git') {
      if (noun === 'fetch') await world.git.hold
      return git(world, argv.slice(1))
    }
    if (cli === 'claude') {
      if (argv.slice(1).join(' ') === 'plugin list --json') return ok(world.plugins)
      world.forks.push({ argv, timeoutMs: e.init?.timeoutMs })
      const ends = world.forkEnds
      await world.forkHold
      if ('deny' in ends) return ends
      if ('stderr' in ends) return failed(ends.stderr)
      const { said, exitCode = 0, isError = false } = ends
      return { value: { ...ok({ type: 'result', is_error: isError, result: said }).value, exitCode } }
    }
    expect(['gh', 'glab']).toContain(cli)
    world.calls.push(argv)
    if (world.failure === 'missing') return { deny: `spawn ${cli} ENOENT` }
    if (world.failure === 'timeout') return { deny: `${cli} timed out after 60000 ms` }
    const isIssues = cli === 'gh' ? noun === 'issue' : String(argv[2]).includes('/issues')
    const isMergeRequests = cli === 'gh' ? noun === 'pr' : String(argv[2]).includes('/merge_requests')
    const isPipelines = cli === 'gh' ? noun === 'run' : String(argv[2]).includes('/pipelines')
    const isProject = cli === 'gh' ? noun === 'repo' : argv[2] === 'projects/:id'
    if (isProject && world.projectFailsAfter !== undefined) {
      await world.projectFailsAfter
      return failed('HTTP 502')
    }
    if (isIssues) {
      world.issueCalls += 1
      await world.hold
    }
    if (world.failure !== undefined) return failed(world.failure)
    if (isIssues && world.issuesFailure !== undefined) return failed(world.issuesFailure)
    if (isMergeRequests) {
      world.mergeRequestCalls.push(argv)
      if (world.mergeRequestsFailure !== undefined) return failed(world.mergeRequestsFailure)
      return ok(mergeRequestsAnswer(world, cli!, argv))
    }
    if (isPipelines) {
      world.pipelineCalls.push(argv)
      if (world.pipelinesFailure !== undefined) return failed(world.pipelinesFailure)
      return ok(pipelinesAnswer(world, cli!, argv))
    }
    if (cli === 'gh') {
      if (noun === 'issue') return ok(world.issues.map(asGithub))
      if (noun === 'label') return ok(LABELS.map(one => ({ name: one.name, color: one.color.slice(1) })))
      return ok({ name: 'my-project', defaultBranchRef: { name: world.defaultBranch } })
    }
    if (isIssues) return ok(world.issues.map(asGitlab))
    if (String(argv[2]).includes('/labels')) return ok(LABELS)
    return ok({ name: 'my-project', default_branch: world.defaultBranch })
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()

  return { clock, toolIds, runs, toasts }
}

const SKILLS = ['mattpocock-skills:triage', 'mattpocock-skills:implement', 'mattpocock-skills:wayfinder']
const newWorld = (tracker: Tracker = 'gitlab'): World => ({
  remote: REMOTE[tracker],
  defaultBranch: 'main',
  git: {
    repo: true,
    branch: 'main',
    dirty: false,
    untracked: false,
    ahead: 0,
    behind: 0,
    unfetched: 0,
    elsewhere: false,
  },
  gitCalls: [],
  log: [],
  pluginConfigs: {},
  otherConfigs: {},
  issues: [...ISSUES],
  mergeRequests: [...MERGE_REQUESTS],
  mergeRequestCalls: [],
  pipelines: [...PIPELINES],
  pipelineCalls: [],
  issueCalls: 0,
  calls: [],
  commands: [...SKILLS],
  status: 'idle',
  model: 'fable',
  defaultModel: 'fable',
  draft: '',
  transcriptPath: '/home/me/.claude/projects/-repo/5e55-10n.jsonl',
  hasTranscript: true,
  plugins: [
    { id: 'mattpocock-skills@other', enabled: false, installPath: '/plugins/disabled' },
    { id: 'mattpocock-skills@mattpocock', enabled: true, installPath: '/plugins/matt' },
  ],
  forks: [],
  forkEnds: { said: 'NO ISSUE: nothing worth proposing' },
})
const withOptions = (options: Record<string, unknown>) => ({ 'issues@agent-plugins': { options } })

for (const tracker of TRACKERS)
  test(`${tracker}: each issue is a card: bold amber number, bold title, chips and compact age`, async ($, on) => {
    await setup($, on, newWorld(tracker))
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: /^my-project$/ })).toBeDefined()
      const number = await ui.find({ type: 'Text', text: '#40' })
      expect(number?.props.color).toBe(AMBER)
      expect(number?.props.bold).toBe(true)
      const title = await ui.find({ type: 'Text', text: 'Crash when the config file is empty' })
      expect(title?.props.bold).toBe(true)
      expect(await ui.find({ type: 'Text', text: chipText(surface, 'ready-for-agent') })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^2d$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^8d$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^new$/ })).toBeUndefined()
      const cards = (await ui.findAll({ type: 'Box' })).filter(
        box => box.props.borderStyle === 'round' && box.props.borderColor === GREY,
      )
      expect(cards).toHaveLength(3)
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: label colors are normalized to #rrggbb`, async ($, on) => {
    await setup($, on, newWorld(tracker))
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      const dots = await ui.findAll({ type: 'Text', text: '● ' })
      expect(dots.map(one => one.props.color)).toContain('#428bca')
      await ui.unmount()
    }
  })

test('github: issues come from gh issue list (no pull requests), never gh api', async ($, on) => {
  const world = newWorld('github')
  await setup($, on, world)
  expect(world.calls).toContainEqual([
    'gh',
    'issue',
    'list',
    '--state',
    'open',
    '--limit',
    '100',
    '--json',
    'number,title,labels,updatedAt',
  ])
  expect(world.calls).toContainEqual(['gh', 'label', 'list', '--limit', '100', '--json', 'name,color'])
  expect(world.calls).toContainEqual(['gh', 'repo', 'view', '--json', 'name,defaultBranchRef'])
  expect(world.calls.filter(argv => argv[1] === 'api')).toEqual([])
})

test('tracker auto: a github.com remote reads GitHub, gitlab.com and self-hosted read GitLab', async ($, on) => {
  const world = newWorld('github')
  const { clock } = await setup($, on, world)
  expect(world.calls.map(argv => argv[0])).toEqual(['gh', 'gh', 'gh', 'gh', 'gh'])
  for (const [remote, cli] of [
    ['git@gitlab.com:team/my-project.git', 'glab'],
    ['ssh://git@git.corp.example:2222/team/my-project.git', 'glab'],
    ['https://github.com/team/my-project', 'gh'],
  ] as const) {
    world.remote = remote
    world.calls = []
    await clock.advance(61_000)
    await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
    await clock.settle()
    expect(world.calls.map(argv => argv[0])).toContain(cli)
    expect(new Set(world.calls.map(argv => argv[0])).size).toBe(1)
  }
})

test('tracker auto with no remote falls back to GitLab', async ($, on) => {
  const world = newWorld()
  world.remote = null
  await setup($, on, world)
  expect(world.calls.map(argv => argv[0])).toEqual(['glab', 'glab', 'glab', 'glab', 'glab'])
})

test('an explicit tracker in the merged settings wins over the remote', async ($, on) => {
  const world = newWorld('github')
  world.pluginConfigs = withOptions({ tracker: 'gitlab' })
  await setup($, on, world)
  expect(world.calls.map(argv => argv[0])).toEqual(['glab', 'glab', 'glab', 'glab', 'glab'])
})

test(
  'the tracker option given at load applies when the settings hold none',
  { options: { tracker: 'github' } },
  async ($, on) => {
    const world = newWorld('gitlab')
    await setup($, on, world)
    expect(world.calls.map(argv => argv[0])).toEqual(['gh', 'gh', 'gh', 'gh', 'gh'])
  },
)

test('a settings change mid-session applies at the next refresh', async ($, on) => {
  const world = newWorld('github')
  const { clock } = await setup($, on, world)
  expect(world.calls.map(argv => argv[0])).toEqual(['gh', 'gh', 'gh', 'gh', 'gh'])
  world.pluginConfigs = withOptions({ tracker: 'gitlab' })
  world.calls = []
  await clock.advance(61_000)
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  await clock.settle()
  expect(world.calls.map(argv => argv[0])).toEqual(['glab', 'glab', 'glab', 'glab', 'glab'])
})

test(
  'an option removed from the settings mid-session falls back to its default, not the load-time value',
  { options: { tracker: 'gitlab' } },
  async ($, on) => {
    const world = newWorld('github')
    world.pluginConfigs = withOptions({ tracker: 'gitlab' })
    const { clock } = await setup($, on, world)
    expect(world.calls.map(argv => argv[0])).toEqual(['glab', 'glab', 'glab', 'glab', 'glab'])
    world.pluginConfigs = withOptions({})
    world.calls = []
    await clock.advance(61_000)
    await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
    await clock.settle()
    expect(world.calls.map(argv => argv[0])).toEqual(['gh', 'gh', 'gh', 'gh', 'gh'])
  },
)

test('settings.local.json wins over settings.json, which wins over the user settings, option by option', async ($, on) => {
  const world = newWorld('github')
  world.otherConfigs = {
    user: withOptions({ tracker: 'gitlab', implementModel: 'haiku', triageModel: 'haiku', wayfindModel: 'haiku' }),
    project: withOptions({ tracker: 'github', implementModel: 'sonnet', triageModel: 'sonnet' }),
  }
  world.pluginConfigs = withOptions({ implementModel: 'session' })
  world.issues = [...ISSUES, issue(50, 'Map the export rewrite', ['wayfinder:map'], DAY)]
  await setup($, on, world)
  expect(world.calls[0]?.[0]).toBe('gh')
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    for (const [number, model] of [
      [40, 'session'],
      [35, 'sonnet'],
      [50, 'haiku'],
    ] as const) {
      await ui.press({ key: `action:${number}` })
      expect((await picker(ui))?.props.value).toBe(model)
      await ui.press({ key: `cancel:${number}` })
    }
    await ui.unmount()
  }
})

test('a --plugin-dir key (issues@inline) is read too', async ($, on) => {
  const world = newWorld('github')
  world.pluginConfigs = {
    'other@agent-plugins': { options: { tracker: 'github' } },
    'issues@inline': { options: { tracker: 'gitlab' } },
  }
  await setup($, on, world)
  expect(world.calls.map(argv => argv[0])).toEqual(['glab', 'glab', 'glab', 'glab', 'glab'])
})

test('separators never wrap: one fixed rule clipped by a one-row box, at any width', async ($, on) => {
  await setup($, on, newWorld())
  const seen = new Set<string>()
  for (const surface of SURFACES)
    for (const bodyColumns of [10, 70, 200]) {
      const ui = await $.ui.mount({ ...PANE, surface, props: { ...PANE.props, bodyColumns } })
      const rules = await ui.findAll({ type: 'Text', text: /─/ })
      expect(rules.length).toBeGreaterThan(0)
      for (const rule of rules) {
        expect(rule.props.wrap).toBe('clip')
        seen.add(rule.text)
      }
      const clips = (await ui.findAll({ type: 'Box' })).filter(
        box => box.props.height === 1 && box.props.overflow === 'hidden',
      )
      expect(clips).toHaveLength(rules.length)
      await ui.unmount()
    }
  expect(seen.size).toBe(1)
})

test('row chips: half-block caps on the terminal, a round colored box on Desktop', async ($, on) => {
  await setup($, on, newWorld())
  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const left = await terminal.findAll({ type: 'Text', text: '▐' })
  const right = await terminal.findAll({ type: 'Text', text: '▌' })
  expect(left.map(one => one.props.color)).toContain('#1f1f1f')
  expect(right.map(one => one.props.color)).toContain('#1f1f1f')
  expect((await leaf(terminal, ' bug '))?.props.backgroundColor).toBe('#1f1f1f')
  await terminal.unmount()

  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await desktop.find({ type: 'Text', text: '▐' })).toBeUndefined()
  const box = (await desktop.findAll({ type: 'Box' })).find(one => one.props.backgroundColor === '#1f1f1f')
  expect(box?.props.borderStyle).toBe('round')
  expect(box?.props.borderColor).toBe('#1f1f1f')
  await desktop.unmount()
})

test('only the terminal list scrolls on its own: other surfaces get no overflowY', async ($, on) => {
  await setup($, on, newWorld())
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const boxes = await ui.findAll({ type: 'Box' })
    const scrolling = boxes.filter(box => 'overflowY' in box.props)
    expect(scrolling.map(box => box.props.overflowY)).toEqual(surface === 'terminal' ? ['scroll'] : [])
    await ui.unmount()
  }
})

test('chip text is black or white by contrast with the label color', async ($, on) => {
  await setup($, on, newWorld())
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await leaf(ui, chipText(surface, 'bug')))?.props.color).toBe('#ffffff')
    expect((await leaf(ui, chipText(surface, 'enhancement')))?.props.color).toBe('#000000')
    await ui.unmount()
  }
})

test('a scoped label renders as two joined parts', async ($, on) => {
  await setup($, on, newWorld())
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const scope = await leaf(ui, chipText(surface, 'weight'))
    const value = await leaf(ui, chipText(surface, '2'))
    // Desktop: the chip's Box already paints the scope's tone
    expect(scope?.props.backgroundColor).toBe(surface === 'terminal' ? '#6699cc' : undefined)
    expect(value?.props.backgroundColor).toBe('#b3cce6')
    expect(await leaf(ui, chipText(surface, 'weight::2'))).toBeUndefined()
    await ui.unmount()
  }
})

test('filter chips count per label, filter the rows, and say when none match', async ($, on) => {
  const world = newWorld()
  const { clock } = await setup($, on, world)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^ all 3 $/ }))?.props.inverse, ' all 3 ').toBe(true)
    expect((await ui.find({ type: 'Text', text: /^enhancement 1$/ }))?.props.dimColor, 'enhancement 1').toBe(true)
    expect((await ui.find({ type: 'Text', text: /^bug 1$/ }))?.props.dimColor, 'bug 1').toBe(true)
    const dots = await ui.findAll({ type: 'Text', text: '● ' })
    expect(dots.map(one => one.props.color)).toContain('#1f1f1f')

    await ui.press({ key: 'label:enhancement' })
    expect(await ui.find({ type: 'Text', text: '#37' }), '#37').toBeDefined()
    expect(await ui.find({ type: 'Text', text: '#40' })).toBeUndefined()
    // the active filter is the filled chip, in a Button on Desktop too, so padded on both
    const active = await leaf(ui, ' enhancement 1 ')
    expect(active?.props.backgroundColor).toBe('#f0f0a0')
    expect(await ui.find({ type: 'Text', text: /^all 3$/ }), 'all 3').toBeDefined()

    await ui.press({ key: 'filter-all' })
    expect(await ui.find({ type: 'Text', text: '#40' })).toBeDefined()
    await ui.unmount()
  }

  // The only bug gets closed while the bug filter is selected.
  const picker = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await picker.press({ key: 'label:bug' })
  await picker.unmount()
  world.issues = ISSUES.filter(one => one.number !== 40)
  await $.tool.call({ tool: 'Bash', command: 'glab issue close 40' })
  await clock.settle()
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(
      await ui.find({ type: 'Text', text: 'No open issues with this label.' }),
      'No open issues with this label.',
    ).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^ bug 0 $/ }), ' bug 0 ').toBeDefined()
    await ui.unmount()
  }
})

for (const tracker of TRACKERS)
  test(`${tracker}: the summary row shows the open count and the triage label counts`, async ($, on) => {
    await setup($, on, newWorld(tracker))
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...BAND, surface })
      expect(await ui.find({ type: 'Text', text: 'issues' })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /3 open/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /1 needs-triage/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /1 ready-for-agent/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /1 ready-for-human/ })).toBeDefined()
      const squares = await ui.findAll({ type: 'Text', text: '■' })
      expect(squares.map(one => one.props.color)).toEqual(['#e17d0f', '#428bca', '#5cb85c'])
      await ui.unmount()
    }
  })

test('custom triage labels drive the summary row and the action buttons', async ($, on) => {
  const world = newWorld('github')
  world.pluginConfigs = withOptions({
    needsTriageLabel: 'bug',
    readyForAgentLabel: 'agent-ready',
    readyForHumanLabel: 'enhancement',
    wayfinderMapLabel: 'weight::2',
  })
  world.issues = [
    issue(40, 'Crash when the config file is empty', ['ready-for-agent'], 2 * DAY),
    issue(41, 'Retry the export', ['agent-ready'], DAY),
    issue(42, 'Map the rewrite', ['weight::2'], DAY),
    issue(43, 'Odd crash', ['bug'], DAY),
    issue(44, 'Nicer docs', ['enhancement'], DAY),
  ]
  await setup($, on, world)
  for (const surface of SURFACES) {
    const band = await $.ui.mount({ ...BAND, surface })
    expect(await band.find({ type: 'Text', text: /1 bug/ })).toBeDefined()
    expect(await band.find({ type: 'Text', text: /1 agent-ready/ })).toBeDefined()
    expect(await band.find({ type: 'Text', text: /1 enhancement/ })).toBeDefined()
    expect(await band.find({ type: 'Text', text: /ready-for-agent/ })).toBeUndefined()
    const squares = await band.findAll({ type: 'Text', text: '■' })
    expect(squares.map(one => one.props.color)).toEqual(['#1f1f1f', '#aa00aa', '#f0f0a0'])
    await band.unmount()

    const pane = await $.ui.mount({ ...PANE, surface })
    const buttons = (await pane.findAll({ type: 'Button' })).filter(one => String(one.key).startsWith('action:'))
    expect(buttons.map(one => one.key)).toEqual(['action:41', 'action:42', 'action:43'])
    await pane.press({ key: 'action:41' })
    expect(await pane.find({ type: 'Text', text: 'Clear and implement' })).toBeDefined()
    await pane.press({ key: 'cancel:41' })
    await pane.unmount()
  }
})

test('the first refresh marks nothing new', async ($, on) => {
  await setup($, on, newWorld())
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /^new$/ })).toBeUndefined()
    await ui.unmount()
  }
})

for (const tracker of TRACKERS)
  test(`${tracker}: a Bash ${CLI[tracker]} issue create refreshes and marks the new issue; ls does not`, async ($, on) => {
    const cli = CLI[tracker]
    const world = newWorld(tracker)
    const { clock, toolIds } = await setup($, on, world)
    expect(world.issueCalls).toBe(1)

    await $.tool.call({ tool: 'Bash', command: 'ls' })
    await clock.settle()
    expect(world.issueCalls).toBe(1)

    world.issues = [issue(42, 'Add retry to the export job', ['enhancement', 'needs-triage'], 0), ...ISSUES]
    await $.tool.call({ tool: 'Bash', command: `${cli} issue create --title "Add retry"` })
    await clock.settle()
    expect(world.issueCalls).toBe(2)

    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: /^new$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: new RegExp(`after ${cli} issue create`) })).toBeDefined()
      expect(await ui.findAll({ type: 'Text', text: /^new$/ })).toHaveLength(1)
      await ui.unmount()

      const row = await $.ui.mount({
        plugin: 'issues',
        surface,
        component: 'ToolUse',
        requestId: toolIds[1]!,
        props: {
          tool_use_id: toolIds[1]!,
          tool: 'Bash',
          input: { command: `${cli} issue create --title "Add retry"` },
          isRunning: false,
          isErrored: false,
          isInterrupted: false,
        },
      })
      expect(await row.find({ type: 'Text', text: `⎿ issues: pane refreshed (${cli} command detected)` })).toBeDefined()
      await row.unmount()
    }
  })

const RECOGNIZED = {
  github: {
    yes: [
      'gh issue list',
      'gh issue close 3',
      'gh api repos/team/my-project/issues/3/comments',
      'cd x && gh issue edit 3 --add-label bug',
      'gh pr create --fill',
      'gh pr list',
      'gh api repos/team/my-project/pulls/3/reviews',
      'git push -u origin 5-fix',
      'git -C /repo push',
      'gh run list',
      'gh run watch 123',
      'gh api repos/team/my-project/actions/runs',
    ],
    no: [
      'glab issue list',
      'glab mr list',
      'glab ci status',
      'gh repo view',
      'gh api repos/team/my-project/commits',
      'echo high issue',
      'git status',
      'echo git pushed',
    ],
  },
  gitlab: {
    yes: [
      'glab issue list',
      'glab issue close 3',
      'glab api projects/:id/issues/3/notes',
      'glab mr list',
      'glab mr create --fill',
      'glab api projects/:id/merge_requests/3/notes',
      'git push',
      'glab ci status',
      'glab ci view',
      'glab pipeline list',
      'glab api projects/:id/pipelines/3/jobs',
    ],
    no: [
      'gh issue list',
      'gh pr list',
      'gh run list',
      'glab repo view',
      'glab api projects/:id/repository/commits',
      'git commit -m push',
    ],
  },
}

for (const tracker of TRACKERS)
  test(`${tracker}: the driver recognizes only its own CLI's issue commands`, async ($, on) => {
    const world = newWorld(tracker)
    const { clock } = await setup($, on, world)
    for (const command of RECOGNIZED[tracker].no) {
      await $.tool.call({ tool: 'Bash', command })
      await clock.settle()
    }
    expect(world.issueCalls, 'no refresh').toBe(1)
    for (const command of RECOGNIZED[tracker].yes) {
      await $.tool.call({ tool: 'Bash', command })
      await clock.settle()
    }
    expect(world.issueCalls).toBe(1 + RECOGNIZED[tracker].yes.length)
  })

test('prompt submit refreshes only when the data is older than 60 s', async ($, on) => {
  const world = newWorld()
  const { clock } = await setup($, on, world)
  expect(world.issueCalls).toBe(1)

  await clock.advance(30_000)
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  await clock.settle()
  expect(world.issueCalls).toBe(1)

  await clock.advance(31_000)
  await $.prompt.submit({ text: 'hi again', wait: false, origin: { kind: 'composer' } })
  await clock.settle()
  expect(world.issueCalls).toBe(2)
})

test('the timed refresh runs at the configured interval', { options: { refreshMinutes: 2 } }, async ($, on) => {
  const world = newWorld()
  const { clock } = await setup($, on, world)
  await clock.advance(2 * 60_000)
  await clock.settle()
  expect(world.issueCalls).toBe(2)
})

test('a refused session swap triggers no refresh', async ($, on) => {
  const world = newWorld()
  on('session.load', () => ({ skip: 'vetoed' }))
  const { clock } = await setup($, on, world)
  const result = await $.session.load({ messages: [] })
  await clock.settle()
  expect(result.skip).toBe('vetoed')
  expect(world.issueCalls).toBe(1)
})

// shortcut: the kit cannot mint a session.load { id }, so the swap's restart runs via session.start; revisit when it can
test(
  'restarting the checks leaves one timer: one timed fetch per interval',
  { options: { refreshMinutes: 2 } },
  async ($, on) => {
    const world = newWorld()
    const { clock } = await setup($, on, world)
    await clock.advance(60_000)
    for (let i = 0; i < 3; i++) {
      await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
      await clock.settle()
    }
    const before = world.issueCalls
    for (const surface of SURFACES) {
      const pane = await $.ui.mount({ ...PANE, surface })
      expect(await pane.find({ type: 'Text', text: /next check in 2 min/ })).toBeDefined()
      expect(await pane.find({ type: 'Text', text: /Loading open issues/ })).toBeUndefined()
      expect(await leaf(pane, '#40')).toBeDefined()
      await pane.unmount()
      const band = await $.ui.mount({ ...BAND, surface })
      expect(await band.find({ type: 'Text', text: exactly('3 open') })).toBeDefined()
      await band.unmount()
    }
    // the timed check runs when the footer said, once, and not at the first timer's tick
    await clock.advance(2 * 60_000 - 1)
    await clock.settle()
    expect(world.issueCalls).toBe(before)
    await clock.advance(1)
    await clock.settle()
    expect(world.issueCalls).toBe(before + 1)
  },
)

const ERRORS: readonly (readonly [Tracker, string, string])[] = [
  ['gitlab', 'missing', 'glab is not installed (or not on PATH).'],
  ['gitlab', 'timeout', 'GitLab API error: glab did not answer in time.'],
  [
    'gitlab',
    'Unable to expand placeholder in path: none of the git remotes configured for this repository point to a known GitLab host. Please use `glab auth login` to authenticate.',
    'No GitLab remote in this folder.',
  ],
  [
    'gitlab',
    'GET https://gitlab.com/api/v4/projects/1: 401 {message: 401 Unauthorized}',
    'glab is not logged in: run glab auth login.',
  ],
  [
    'gitlab',
    'GET https://gitlab.com/api/v4/projects/1/issues: 500 Internal Server Error',
    'GitLab API error: GET https://gitlab.com/api/v4/projects/1/issues: 500 Internal Server Error',
  ],
  ['github', 'missing', 'gh is not installed (or not on PATH).'],
  ['github', 'timeout', 'GitHub API error: gh did not answer in time.'],
  [
    'github',
    'none of the git remotes configured for this repository point to a known GitHub host. To tell gh about a new GitHub host, please use `gh auth login`',
    'No GitHub remote in this folder.',
  ],
  ['github', 'no git remotes found', 'No GitHub remote in this folder.'],
  [
    'github',
    'To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.',
    'gh is not logged in: run gh auth login.',
  ],
  ['github', 'HTTP 401: Bad credentials (https://api.github.com/graphql)', 'gh is not logged in: run gh auth login.'],
  [
    'github',
    "GraphQL: Could not resolve to a Repository with the name 'team/my-project'. (repository)",
    "GitHub API error: GraphQL: Could not resolve to a Repository with the name 'team/my-project'. (repository)",
  ],
]

for (const [tracker, failure, message] of ERRORS) {
  test(`${tracker} error state: ${message}`, async ($, on) => {
    const world = newWorld(tracker)
    const { clock } = await setup($, on, world)
    world.failure = failure
    await $.tool.call({ tool: 'Bash', command: `${CLI[tracker]} issue list` })
    await clock.settle()
    for (const surface of SURFACES) {
      const pane = await $.ui.mount({ ...PANE, surface })
      expect(await pane.find({ type: 'Text', text: message })).toBeDefined()
      expect(await pane.find({ type: 'Text', text: '#40' })).toBeUndefined()
      await pane.unmount()
      const band = await $.ui.mount({ ...BAND, surface })
      expect(await band.find({ type: 'Text', text: message })).toBeDefined()
      expect(await band.find({ type: 'Text', text: /open/ })).toBeUndefined()
      await band.unmount()
    }
  })
}

test('a trigger during an in-flight refresh causes at most one extra refresh', async ($, on) => {
  const world = newWorld()
  const { clock } = await setup($, on, world)
  let release = () => {}
  world.hold = new Promise(resolve => (release = resolve))

  await $.tool.call({ tool: 'Bash', command: 'glab issue create -t a' })
  await clock.settle()
  expect(world.issueCalls).toBe(2)
  await $.tool.call({ tool: 'Bash', command: 'glab issue create -t b' })
  await $.tool.call({ tool: 'Bash', command: 'glab issue close 3' })
  await $.tool.call({ tool: 'Bash', command: 'glab api projects/:id/issues/3/notes' })
  await clock.settle()
  expect(world.issueCalls).toBe(2)

  world.hold = undefined
  release()
  await clock.settle()
  expect(world.issueCalls).toBe(3)
})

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

// Branch state, Drift, Pull and Alignment (#16).

const fetches = (world: World) => world.gitCalls.filter(args => args[0] === 'fetch')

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

type Kit = Awaited<ReturnType<typeof setup>>

// The clone back to `git` and the pane reading it, toasts and runs emptied: a fresh start for the next surface.
const startOver = async ($: Parameters<TestBody>[0], kit: Kit, world: World, git: Partial<Git>) => {
  world.git = { ...newWorld().git, ...git }
  kit.runs.length = 0
  kit.toasts.length = 0
  await kit.clock.advance(61_000)
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  await kit.clock.settle()
  world.gitCalls = []
  world.log = []
}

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

// What a Link shows: the kit's text leads with its href.
type Found = { text: string; props: Record<string, unknown> }
const shown = (link: Found | undefined) => link?.text.replace(String(link.props.href), '')

// The tracker's own words for a merge request.
const MR_WORDS = {
  github: { title: 'Pull requests', noun: 'pull requests', sigil: '#' },
  gitlab: { title: 'Merge requests', noun: 'merge requests', sigil: '!' },
}

for (const tracker of TRACKERS)
  test(`${tracker}: the tabs count the open issues and the open ${MR_WORDS[tracker].noun}; the header names the project`, async ($, on) => {
    const world = newWorld(tracker)
    world.mergeRequests = [...MERGE_REQUESTS, ...history('merged', 3, 100)]
    await setup($, on, world)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: exactly('my-project') })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /Issues ·/ })).toBeUndefined()
      expect((await ui.find({ type: 'Text', text: exactly(' Issues 3 ') }))?.props.inverse).toBe(true)
      expect((await ui.find({ type: 'Text', text: exactly(`${MR_WORDS[tracker].title} 3`) }))?.props.dimColor).toBe(
        true,
      )
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: a refresh makes one tracker call more than the issues alone, for the open ${MR_WORDS[tracker].noun}`, async ($, on) => {
    const world = newWorld(tracker)
    await setup($, on, world)
    expect(world.calls).toHaveLength(4 + 1)
    expect(world.mergeRequestCalls).toEqual([
      tracker === 'github'
        ? [
            'gh',
            'pr',
            'list',
            '--state',
            'open',
            '--limit',
            '100',
            '--json',
            'number,title,url,isDraft,mergeable,headRefName,author,updatedAt,closingIssuesReferences',
          ]
        : ['glab', 'api', 'projects/:id/merge_requests?state=opened&per_page=100'],
    ])
  })

for (const tracker of TRACKERS)
  test(`${tracker}: each ${MR_WORDS[tracker].noun.slice(0, -1)} row links ↗, number and title to its page, with badges, branch, author, age and linked issue`, async ($, on) => {
    await setup($, on, newWorld(tracker))
    const { sigil } = MR_WORDS[tracker]
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:mergeRequests' })
      expect((await ui.find({ type: 'Text', text: exactly(' open ') }))?.props.inverse).toBe(true)
      const links = await ui.findAll({ type: 'Link' })
      expect(links.map(one => [shown(one), one.props.href])).toEqual([
        [`↗ ${sigil}12 Handle the empty config file`, MR_URL[tracker](12)],
        [`↗ ${sigil}13 Draft: rework the export`, MR_URL[tracker](13)],
        [`↗ ${sigil}14 Rename the settings command`, MR_URL[tracker](14)],
      ])
      expect(await ui.findAll({ type: 'Text', text: exactly('[draft]') })).toHaveLength(1)
      expect(await ui.findAll({ type: 'Text', text: exactly('[conflicts]') })).toHaveLength(1)
      expect(await ui.find({ type: 'Text', text: exactly('40-empty-config') })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: exactly('@bob') })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: exactly('3h') })).toBeDefined()
      // #12 closes #40 on both; #14's branch 37-… links #37 on GitLab only; feature-x links none
      const linked = (await ui.findAll({ type: 'Text', text: /^#\d+$/ })).map(one => one.text)
      expect(linked).toEqual(tracker === 'github' ? ['#40'] : ['#40', '#37'])
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: an issue card links its open ${MR_WORDS[tracker].noun.slice(0, -1)}, and only that`, async ($, on) => {
    await setup($, on, newWorld(tracker))
    const { sigil } = MR_WORDS[tracker]
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      const links = await ui.findAll({ type: 'Link' })
      expect(links.map(one => [shown(one), one.props.href])).toEqual(
        tracker === 'github'
          ? [[`↗ ${sigil}12`, MR_URL[tracker](12)]]
          : [
              [`↗ ${sigil}12`, MR_URL[tracker](12)],
              [`↗ ${sigil}14`, MR_URL[tracker](14)],
            ],
      )
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: merged loads 20 at a time on demand; Show more appends, then goes; open makes no call`, async ($, on) => {
    const world = newWorld(tracker)
    world.mergeRequests = [...MERGE_REQUESTS, ...history('merged', 45, 100), ...history('closed', 2, 200)]
    const { clock } = await setup($, on, world)
    const { sigil } = MR_WORDS[tracker]
    for (const surface of SURFACES) {
      world.mergeRequestCalls = []
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:mergeRequests' })
      expect(world.mergeRequestCalls).toHaveLength(0)

      await ui.press({ key: 'mr:merged' })
      await clock.settle()
      expect(world.mergeRequestCalls).toHaveLength(1)
      let links = await ui.findAll({ type: 'Link' })
      expect(links).toHaveLength(20)
      expect(shown(links[0])).toBe(`↗ ${sigil}100 merged change 100`)
      expect(await ui.find({ type: 'Button', key: 'more' })).toBeDefined()

      await ui.press({ key: 'more' })
      await clock.settle()
      links = await ui.findAll({ type: 'Link' })
      expect(links).toHaveLength(40)
      expect(shown(links[20])).toBe(`↗ ${sigil}120 merged change 120`)

      await ui.press({ key: 'more' })
      await clock.settle()
      links = await ui.findAll({ type: 'Link' })
      expect(links.map(one => shown(one)?.split(' ')[1])).toEqual(
        history('merged', 45, 100).map(one => `${sigil}${one.number}`),
      )
      expect(await ui.find({ type: 'Button', key: 'more' })).toBeUndefined()
      expect(world.mergeRequestCalls).toHaveLength(3)

      // closed without merge only
      await ui.press({ key: 'mr:closed' })
      await clock.settle()
      links = await ui.findAll({ type: 'Link' })
      expect(links.map(one => shown(one)?.split(' ')[1])).toEqual([`${sigil}200`, `${sigil}201`])
      expect(await ui.find({ type: 'Button', key: 'more' })).toBeUndefined()

      const before = world.mergeRequestCalls.length
      await ui.press({ key: 'mr:open' })
      await clock.settle()
      expect(world.mergeRequestCalls).toHaveLength(before)
      expect(await ui.findAll({ type: 'Link' })).toHaveLength(3)
      await ui.press({ key: 'tab:issues' })
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: each filter says when it has no ${MR_WORDS[tracker].noun}`, async ($, on) => {
    const world = newWorld(tracker)
    world.mergeRequests = []
    const { clock } = await setup($, on, world)
    const { noun, title } = MR_WORDS[tracker]
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:mergeRequests' })
      expect(await ui.find({ type: 'Text', text: exactly(` ${title} 0 `) })).toBeDefined()
      for (const filter of ['merged', 'closed', 'open']) {
        await ui.press({ key: `mr:${filter}` })
        await clock.settle()
        expect(await ui.find({ type: 'Text', text: exactly(`No ${filter} ${noun}.`) }), filter).toBeDefined()
      }
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: a failing ${MR_WORDS[tracker].noun} call leaves the Issues tab working and marks its own tab with !`, async ($, on) => {
    const world = newWorld(tracker)
    world.mergeRequestsFailure = 'HTTP 403: Resource not accessible by integration'
    await setup($, on, world)
    const { title } = MR_WORDS[tracker]
    const message = `${tracker === 'github' ? 'GitHub' : 'GitLab'} API error: HTTP 403: Resource not accessible by integration`
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: exactly(' Issues 3 ') })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: exactly(`${title} !`) })).toBeDefined()
      expect(await leaf(ui, '#40')).toBeDefined()
      expect(await ui.find({ type: 'Text', text: message })).toBeUndefined()
      // no linked merge request on the cards
      expect(await ui.findAll({ type: 'Link' })).toHaveLength(0)
      await ui.press({ key: 'tab:mergeRequests' })
      expect(await ui.find({ type: 'Text', text: message })).toBeDefined()
      await ui.press({ key: 'tab:issues' })
      await ui.unmount()
      const band = await $.ui.mount({ ...BAND, surface })
      expect(await band.find({ type: 'Text', text: exactly('3 open') })).toBeDefined()
      await band.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: a failing issues call leaves the ${MR_WORDS[tracker].noun} tab working and marks Issues with !`, async ($, on) => {
    const world = newWorld(tracker)
    world.issuesFailure = 'HTTP 502: Bad Gateway'
    await setup($, on, world)
    const { title } = MR_WORDS[tracker]
    const message = `${tracker === 'github' ? 'GitHub' : 'GitLab'} API error: HTTP 502: Bad Gateway`
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: exactly(' Issues ! ') })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: message })).toBeDefined()
      await ui.press({ key: 'tab:mergeRequests' })
      expect(await ui.find({ type: 'Text', text: message })).toBeUndefined()
      expect(await ui.findAll({ type: 'Link' })).toHaveLength(3)
      await ui.press({ key: 'tab:issues' })
      await ui.unmount()
      const band = await $.ui.mount({ ...BAND, surface })
      expect(await band.find({ type: 'Text', text: message })).toBeDefined()
      await band.unmount()
    }
  })

test('the selected tab survives a refresh', async ($, on) => {
  const world = newWorld()
  const { clock } = await setup($, on, world)
  const picker = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await picker.press({ key: 'tab:mergeRequests' })
  await picker.unmount()
  await $.tool.call({ tool: 'Bash', command: 'glab mr create --fill' })
  await clock.settle()
  expect(world.issueCalls).toBe(2)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: exactly(' Merge requests 3 ') }))?.props.inverse).toBe(true)
    expect(await ui.findAll({ type: 'Link' })).toHaveLength(3)
    await ui.unmount()
  }
})

test('git push refreshes, and its row names git as the command detected', async ($, on) => {
  const world = newWorld('github')
  const { clock, toolIds } = await setup($, on, world)
  await $.tool.call({ tool: 'Bash', command: 'git push -u origin 40-empty-config' })
  await clock.settle()
  expect(world.issueCalls).toBe(2)
  for (const surface of SURFACES) {
    const row = await $.ui.mount({
      plugin: 'issues',
      surface,
      component: 'ToolUse',
      requestId: toolIds[0]!,
      props: {
        tool_use_id: toolIds[0]!,
        tool: 'Bash',
        input: { command: 'git push -u origin 40-empty-config' },
        isRunning: false,
        isErrored: false,
        isInterrupted: false,
      },
    })
    expect(await row.find({ type: 'Text', text: '⎿ issues: pane refreshed (git command detected)' })).toBeDefined()
    await row.unmount()
  }
})

test('a tracker change drops the loaded pages and goes back to open, never loading forever', async ($, on) => {
  const world = newWorld('gitlab')
  world.mergeRequests = [...MERGE_REQUESTS, ...history('merged', 2, 100)]
  const { clock } = await setup($, on, world)
  const picker = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await picker.press({ key: 'tab:mergeRequests' })
  await picker.press({ key: 'mr:merged' })
  await clock.settle()
  await picker.unmount()
  world.pluginConfigs = withOptions({ tracker: 'github' })
  world.remote = REMOTE.github
  await $.tool.call({ tool: 'Bash', command: 'glab issue list' })
  await clock.settle()
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: exactly(' open ') }))?.props.inverse).toBe(true)
    expect(await ui.find({ type: 'Text', text: /Loading/ })).toBeUndefined()
    expect(await ui.findAll({ type: 'Link' })).toHaveLength(3)
    await ui.unmount()
  }
})

// The tracker's own words for a pipeline.
const PIPELINE_WORDS = {
  github: { title: 'Actions', noun: 'action runs', sigil: '' },
  gitlab: { title: 'Pipelines', noun: 'pipelines', sigil: '#' },
}
const PIPELINE_ARGV = {
  github: [
    'gh',
    'run',
    'list',
    '--limit',
    '20',
    '--json',
    'databaseId,status,conclusion,headBranch,url,workflowName,displayTitle,createdAt,updatedAt',
  ],
  gitlab: ['glab', 'api', 'projects/:id/pipelines?order_by=id&sort=desc&per_page=20'],
}
// A pipeline row's state: icon and normalized word, one Text.
const STATE_TEXT = /^[◐○✓✗⊘»] [a-z]+$/
// A row's dimmed tracker word: lowercase letters and underscores only, unlike every other dimmed text of the tab.
const trackerWords = async (ui: Mounted) =>
  (await ui.findAll({ type: 'Text', text: /^[a-z_]+$/ }))
    .filter(one => one.props.dimColor === true)
    .map(one => (one as Found).text)

for (const tracker of TRACKERS)
  test(`${tracker}: the third tab reads ${PIPELINE_WORDS[tracker].title}, counting only the running and waiting`, async ($, on) => {
    const world = newWorld(tracker)
    const { clock } = await setup($, on, world)
    const { title } = PIPELINE_WORDS[tracker]
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect((await ui.find({ type: 'Text', text: exactly(`${title} ● 2`) }))?.props.dimColor).toBe(true)
      await ui.press({ key: 'tab:pipelines' })
      expect((await ui.find({ type: 'Text', text: exactly(` ${title} ● 2 `) }))?.props.inverse).toBe(true)
      await ui.press({ key: 'tab:issues' })
      await ui.unmount()
    }
    // none running or waiting: the word alone
    world.pipelines = PIPELINES.filter(one => one.gitlab === 'success' || one.gitlab === 'failed')
    await $.tool.call({ tool: 'Bash', command: `${CLI[tracker]} issue list` })
    await clock.settle()
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: exactly(title) })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: new RegExp(`^${title} ●`) })).toBeUndefined()
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: a refresh makes one tracker call more for the latest ${PIPELINE_WORDS[tracker].noun}, of every branch`, async ($, on) => {
    const world = newWorld(tracker)
    await setup($, on, world)
    expect(world.calls).toHaveLength(4 + 1)
    expect(world.pipelineCalls).toEqual([PIPELINE_ARGV[tracker]])
  })

for (const tracker of TRACKERS)
  test(`${tracker}: the tab lists at most 20 ${PIPELINE_WORDS[tracker].noun}, newest first`, async ($, on) => {
    const world = newWorld(tracker)
    world.pipelines = Array.from({ length: 25 }, (_, i) =>
      pipeline(1000 - i, 'main', 'success', ['completed', 'success'], (i + 1) * HOUR),
    )
    await setup($, on, world)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:pipelines' })
      const links = await ui.findAll({ type: 'Link' })
      expect(links.map(one => shown(one))).toEqual(
        world.pipelines.slice(0, 20).map(one => `↗ ${PIPELINE_WORDS[tracker].sigil}${one.id}`),
      )
      await ui.press({ key: 'tab:issues' })
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: each ${PIPELINE_WORDS[tracker].noun.slice(0, -1)} row links ↗ and its id to its page, its branch to an open merge request, with state and age`, async ($, on) => {
    await setup($, on, newWorld(tracker))
    const { sigil } = PIPELINE_WORDS[tracker]
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:pipelines' })
      const links = await ui.findAll({ type: 'Link' })
      expect(links.map(one => [shown(one), one.props.href])).toEqual([
        [`↗ ${sigil}901`, PIPELINE_URL[tracker](901)],
        ['40-empty-config', MR_URL[tracker](12)],
        [`↗ ${sigil}900`, PIPELINE_URL[tracker](900)],
        [`↗ ${sigil}899`, PIPELINE_URL[tracker](899)],
        [`↗ ${sigil}898`, PIPELINE_URL[tracker](898)],
      ])
      // a branch with no open merge request is plain text
      expect(await ui.find({ type: 'Text', text: exactly('feature-y') })).toBeDefined()
      expect((await ui.findAll({ type: 'Text', text: STATE_TEXT })).map(one => one.text)).toEqual([
        '◐ running',
        '✓ passed',
        '○ waiting',
        '✗ failed',
      ])
      expect(await ui.find({ type: 'Text', text: exactly('1h') })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: exactly('1d') })).toBeDefined()
      // GitHub's list names the workflow and the commit; GitLab's has neither
      expect(await ui.findAll({ type: 'Text', text: exactly('CI') })).toHaveLength(tracker === 'github' ? 4 : 0)
      expect(await ui.find({ type: 'Text', text: exactly('Commit on main') })).toEqual(
        tracker === 'github' ? expect.anything() : undefined,
      )
      await ui.press({ key: 'tab:issues' })
      await ui.unmount()
    }
  })

test('the six states each have their own icon and color', async ($, on) => {
  const world = newWorld('gitlab')
  world.pipelines = ['running', 'pending', 'success', 'failed', 'canceled', 'skipped'].map((status, i) =>
    pipeline(500 - i, 'main', status, ['completed', 'success'], HOUR),
  )
  await setup($, on, world)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'tab:pipelines' })
    const states = await ui.findAll({ type: 'Text', text: STATE_TEXT })
    expect(states.map(one => one.text)).toEqual([
      '◐ running',
      '○ waiting',
      '✓ passed',
      '✗ failed',
      '⊘ canceled',
      '» skipped',
    ])
    expect(new Set(states.map(one => one.props.color)).size).toBeGreaterThanOrEqual(5)
    await ui.press({ key: 'tab:issues' })
    await ui.unmount()
  }
})

// Each tracker state, its normalized state, and the tracker's word shown beside it when it says more.
const STATE_MAP = {
  gitlab: [
    ['running', 'running', null],
    ['preparing', 'running', 'preparing'],
    ['created', 'waiting', 'created'],
    ['waiting_for_resource', 'waiting', 'waiting_for_resource'],
    ['pending', 'waiting', 'pending'],
    ['manual', 'waiting', 'manual'],
    ['scheduled', 'waiting', 'scheduled'],
    ['success', 'passed', null],
    ['failed', 'failed', null],
    ['canceled', 'canceled', null],
    ['skipped', 'skipped', null],
    ['something_new', 'waiting', 'something_new'],
  ],
  github: [
    ['in_progress', 'running', null],
    ['queued', 'waiting', 'queued'],
    ['waiting', 'waiting', null],
    ['pending', 'waiting', 'pending'],
    ['requested', 'waiting', 'requested'],
    ['success', 'passed', null],
    ['failure', 'failed', null],
    ['timed_out', 'failed', 'timed_out'],
    ['startup_failure', 'failed', 'startup_failure'],
    ['action_required', 'failed', 'action_required'],
    ['cancelled', 'canceled', null],
    ['skipped', 'skipped', null],
    ['neutral', 'skipped', 'neutral'],
    ['stale', 'skipped', 'stale'],
    ['something_new', 'waiting', 'something_new'],
  ],
} as const
// GitHub's in-flight states are statuses; its finished ones are conclusions of a completed run.
const GITHUB_STATUSES = ['in_progress', 'queued', 'waiting', 'pending', 'requested']

for (const tracker of TRACKERS)
  test(`${tracker}: every tracker state maps to its normalized state; an unknown one shows as waiting with its word`, async ($, on) => {
    const world = newWorld(tracker)
    world.pipelines = STATE_MAP[tracker].map(([raw], i) =>
      pipeline(700 - i, 'main', raw, GITHUB_STATUSES.includes(raw) ? [raw, ''] : ['completed', raw], HOUR),
    )
    await setup($, on, world)
    const icon = { running: '◐', waiting: '○', passed: '✓', failed: '✗', canceled: '⊘', skipped: '»' }
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:pipelines' })
      expect((await ui.findAll({ type: 'Text', text: STATE_TEXT })).map(one => one.text)).toEqual(
        STATE_MAP[tracker].map(([, state]) => `${icon[state]} ${state}`),
      )
      expect(await trackerWords(ui)).toEqual(STATE_MAP[tracker].flatMap(([, , word]) => (word === null ? [] : [word])))
      await ui.press({ key: 'tab:issues' })
      await ui.unmount()
    }
  })

test('github: an unknown status of a run not completed shows as waiting with its word', async ($, on) => {
  const world = newWorld('github')
  world.pipelines = [pipeline(600, 'main', 'running', ['brand_new', ''], HOUR)]
  await setup($, on, world)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'tab:pipelines' })
    expect((await ui.findAll({ type: 'Text', text: STATE_TEXT })).map(one => one.text)).toEqual(['○ waiting'])
    expect(await trackerWords(ui)).toEqual(['brand_new'])
    await ui.press({ key: 'tab:issues' })
    await ui.unmount()
  }
})

for (const tracker of TRACKERS)
  test(`${tracker}: the tab says when there are no ${PIPELINE_WORDS[tracker].noun}`, async ($, on) => {
    const world = newWorld(tracker)
    world.pipelines = []
    await setup($, on, world)
    const { noun } = PIPELINE_WORDS[tracker]
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:pipelines' })
      expect(await ui.find({ type: 'Text', text: exactly(`No ${noun}.`) })).toBeDefined()
      await ui.press({ key: 'tab:issues' })
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: a failing ${PIPELINE_WORDS[tracker].noun} call leaves issues and ${MR_WORDS[tracker].noun} working and marks its own tab with !`, async ($, on) => {
    const world = newWorld(tracker)
    world.pipelinesFailure = 'HTTP 403: Resource not accessible by integration'
    await setup($, on, world)
    const { title } = PIPELINE_WORDS[tracker]
    const message = `${tracker === 'github' ? 'GitHub' : 'GitLab'} API error: HTTP 403: Resource not accessible by integration`
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: exactly(' Issues 3 ') })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: exactly(`${MR_WORDS[tracker].title} 3`) })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: exactly(`${title} !`) })).toBeDefined()
      expect(await leaf(ui, '#40')).toBeDefined()
      expect(await ui.find({ type: 'Text', text: message })).toBeUndefined()
      await ui.press({ key: 'tab:mergeRequests' })
      expect(await ui.findAll({ type: 'Link' })).toHaveLength(3)
      await ui.press({ key: 'tab:pipelines' })
      expect(await ui.find({ type: 'Text', text: message })).toBeDefined()
      await ui.press({ key: 'tab:issues' })
      await ui.unmount()
    }
  })

for (const tracker of TRACKERS)
  test(`${tracker}: the agent's ${CLI[tracker]} CI command refreshes the ${PIPELINE_WORDS[tracker].noun}`, async ($, on) => {
    const world = newWorld(tracker)
    const { clock } = await setup($, on, world)
    world.pipelines = [pipeline(902, 'main', 'running', ['in_progress', ''], 0), ...PIPELINES]
    await $.tool.call({ tool: 'Bash', command: tracker === 'github' ? 'gh run list' : 'glab ci status' })
    await clock.settle()
    expect(world.pipelineCalls).toHaveLength(2)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: exactly(`${PIPELINE_WORDS[tracker].title} ● 3`) })).toBeDefined()
      await ui.unmount()
    }
  })

// The model picker of the confirm row (#31).

const CHOICES = ['opus', 'sonnet', 'haiku', 'session']
const picker = async (ui: {
  findAll: (query: { type: 'Select' }) => Promise<{ key?: string; props: Record<string, unknown> }[]>
}) => (await ui.findAll({ type: 'Select' })).at(0)
const valuesOf = (select: { props: Record<string, unknown> } | undefined) =>
  (select?.props.options as { value: string }[] | undefined)?.map(one => one.value)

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

// The toolbar (#35).

const toolbarOf = async (ui: {
  findAll: (query: { type: 'Button' }) => Promise<{ key: string | undefined; text: string }[]>
}) =>
  (await ui.findAll({ type: 'Button' })).filter(one => one.key?.startsWith('toolbar:')).map(one => [one.key, one.text])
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
