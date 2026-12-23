// The mocked world and the UI helpers the test files share. Not named *.test.ts, or the runner would take it for a test file.
import { expect, mock } from 'claude-code/testing'
import type { On, PromptFillResult, SessionInfo, SessionState, SettingsSource } from 'claude-code'
import type { TestBody } from 'claude-code/testing'

import type { MergeRequestFilter } from '../types'

const NOW = Date.parse('2026-12-21T12:00:00Z')
export const HOUR = 3_600_000
export const DAY = 24 * HOUR
export const SURFACES = ['terminal', 'desktop'] as const
export const TRACKERS = ['github', 'gitlab'] as const
export type Tracker = (typeof TRACKERS)[number]

// The remote each tracker's tests run under, and the CLI its driver calls.
export const REMOTE = {
  github: 'git@github.com:team/my-project.git',
  gitlab: 'https://gitlab.example.com/team/my-project.git',
}
export const CLI = { github: 'gh', gitlab: 'glab' }
// The tracker calls of one refresh: project, issues, labels, merge requests, pipelines, and the details of the merge requests (GitHub's CI and merge state apart).
export const REFRESH_CALLS = { github: 5 + 2, gitlab: 5 + 1 }
// The branch glyph each surface draws: a Nerd Font one on the terminal only.
export const GLYPH: Record<(typeof SURFACES)[number], string> = { terminal: '\ue0a0', desktop: '⎇' }
// The indicator's whole text on a surface, e.g. onBranch('terminal', 'main [⇣3]').
export const onBranch = (surface: (typeof SURFACES)[number], rest: string) => `on ${GLYPH[surface]} ${rest}`
export const exactly = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)

export type Mounted = {
  findAll: (query: { type: string; text: RegExp }) => Promise<{ props: Record<string, unknown> }[]>
}
// The innermost Text showing exactly this: a chip's wrapping Text shows the same words.
export const leaf = async (ui: Mounted, text: string) =>
  (await ui.findAll({ type: 'Text', text: new RegExp(`^${text}$`) })).at(-1)

export const PANE = {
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

export const BAND = {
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
export const issue = (number: number, title: string, labels: string[], age: number): Fixture => ({
  number,
  title,
  labels,
  age,
})

export const ISSUES = [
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
  // the head commit, in the list and in the calls of its own that tell its CI and merge state
  sha: string
  // the head those calls saw, when a push came between them and the list
  movedTo?: string
  // the CI as each tracker's GraphQL words it; null when none ran
  ci: { github: string; gitlab: string } | null
  // whether it can be merged, as each tracker's GraphQL words it
  mergeState: { github: string; gitlab: string }
}
export const mr = (number: number, title: string, branch: string, more: Partial<MrFixture> = {}): MrFixture => ({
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
  sha: `sha-${number}`,
  ci: null,
  mergeState: { github: 'BLOCKED', gitlab: 'NOT_APPROVED' },
  ...more,
})
// #12 closes #40 on both trackers; #14's branch names #37, which only GitLab reads, and on GitHub it closes another repo's #37.
export const MERGE_REQUESTS = [
  mr(12, 'Handle the empty config file', '40-empty-config', { closes: [40], age: 3 * HOUR }),
  mr(13, 'Draft: rework the export', 'feature-x', { draft: true, conflicts: true, author: 'bob', age: DAY }),
  mr(14, 'Rename the settings command', '37-rename-settings', { age: 2 * DAY, closesElsewhere: [37] }),
]
// The tracker's own words for a merge request.
export const MR_WORDS = {
  github: { title: 'Pull requests', noun: 'pull requests', sigil: '#' },
  gitlab: { title: 'Merge requests', noun: 'merge requests', sigil: '!' },
}
export const MR_URL = {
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
  headRefOid: one.sha,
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
  sha: one.sha,
  author: { id: 1, username: one.author },
  updated_at: new Date(NOW - one.age).toISOString(),
})
// What the trackers' GraphQL answers on the open merge requests, as many as the query asks for.
const graphqlAnswer = (world: World, cli: string, argv: string[]) => {
  const query = argv.find(arg => arg.startsWith('query='))!
  const first = Number(/first: ?(\d+)/.exec(query)?.[1])
  const open = world.mergeRequests.filter(one => one.state === 'open').slice(0, first)
  if (cli === 'glab')
    return {
      data: {
        project: {
          mergeRequests: {
            nodes: open.map(one => ({
              iid: String(one.number),
              diffHeadSha: one.movedTo ?? one.sha,
              headPipeline: one.ci && { status: one.ci.gitlab },
              detailedMergeStatus: one.mergeState.gitlab,
              userPermissions: { canMerge: world.permission.gitlab },
            })),
          },
        },
      },
    }
  // GitHub is too slow at mergeStateStatus to answer it for a long list, or beside the CI
  const isMergeState = query.includes('mergeStateStatus')
  if (isMergeState) expect([first, query.includes('statusCheckRollup')]).toEqual([20, false])
  return {
    data: {
      repository: {
        viewerPermission: world.permission.github,
        pullRequests: {
          nodes: open.map(one => ({
            number: one.number,
            headRefOid: one.movedTo ?? one.sha,
            ...(isMergeState
              ? { isDraft: one.draft, mergeStateStatus: one.mergeState.github }
              : { statusCheckRollup: one.ci && { state: one.ci.github } }),
          })),
        },
      },
    },
  }
}
// n merge requests in one state, newest first.
export const history = (state: MergeRequestFilter, n: number, from: number) =>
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
export const pipeline = (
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
export const PIPELINES = [
  pipeline(901, '40-empty-config', 'running', ['in_progress', ''], HOUR),
  pipeline(900, 'main', 'success', ['completed', 'success'], 2 * HOUR),
  pipeline(899, 'feature-y', 'manual', ['waiting', ''], 3 * HOUR),
  pipeline(898, 'main', 'failed', ['completed', 'timed_out'], DAY),
]
export const PIPELINE_URL = {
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
export type Git = {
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

export type World = {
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
  // stderr of the call for their CI alone (on GitLab it tells the merge state too)
  ciFailure?: string
  // stderr of GitHub's call for their merge state alone
  mergeStateFailure?: string
  // what the user may do in the repo: GitHub's viewerPermission, GitLab's canMerge
  permission: { github: string; gitlab: boolean }
  // the argv of every merge
  merges: string[][]
  // stderr of a refused merge, when set
  mergeRefusal?: string
  // resolves a held merge, when set
  mergeHold?: Promise<void>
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

export const setup = async ($: Parameters<TestBody>[0], on: On, world: World) => {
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
    if (argv.includes('PUT')) {
      world.merges.push(argv)
      world.log.push('merge')
      await world.mergeHold
      if (world.mergeRefusal !== undefined) return failed(world.mergeRefusal)
      const number = Number(/\/(\d+)\/merge$/.exec(argv[2]!)?.[1])
      world.mergeRequests = world.mergeRequests.map(one => (one.number === number ? { ...one, state: 'merged' } : one))
      return ok({ merged: true })
    }
    if (argv.includes('viewerDefaultMergeMethod')) return ok({ viewerDefaultMergeMethod: 'SQUASH' })
    if (argv[2] === 'graphql') {
      if (argv.some(arg => arg.includes('mergeStateStatus'))) {
        if (world.mergeStateFailure !== undefined) return failed(world.mergeStateFailure)
      } else if (world.ciFailure !== undefined) return failed(world.ciFailure)
      return ok(graphqlAnswer(world, cli!, argv))
    }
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

export const SKILLS = ['mattpocock-skills:triage', 'mattpocock-skills:implement', 'mattpocock-skills:wayfinder']
export const newWorld = (tracker: Tracker = 'gitlab'): World => ({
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
  permission: { github: 'WRITE', gitlab: true },
  merges: [],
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
export const withOptions = (options: Record<string, unknown>) => ({ 'issues@agent-plugins': { options } })

export const fetches = (world: World) => world.gitCalls.filter(args => args[0] === 'fetch')

type Kit = Awaited<ReturnType<typeof setup>>

// The clone back to `git` and the pane reading it, toasts and runs emptied: a fresh start for the next surface.
export const startOver = async ($: Parameters<TestBody>[0], kit: Kit, world: World, git: Partial<Git>) => {
  world.git = { ...newWorld().git, ...git }
  kit.runs.length = 0
  kit.toasts.length = 0
  await kit.clock.advance(61_000)
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  await kit.clock.settle()
  world.gitCalls = []
  world.log = []
}

// The model picker of the confirm row: its choices, its Select and the values that offers.
export const CHOICES = ['opus', 'sonnet', 'haiku', 'session']

export const picker = async (ui: {
  findAll: (query: { type: 'Select' }) => Promise<{ key?: string; props: Record<string, unknown> }[]>
}) => (await ui.findAll({ type: 'Select' })).at(0)

export const valuesOf = (select: { props: Record<string, unknown> } | undefined) =>
  (select?.props.options as { value: string }[] | undefined)?.map(one => one.value)

export const toolbarOf = async (ui: {
  findAll: (query: { type: 'Button' }) => Promise<{ key: string | undefined; text: string }[]>
}) =>
  (await ui.findAll({ type: 'Button' })).filter(one => one.key?.startsWith('toolbar:')).map(one => [one.key, one.text])
