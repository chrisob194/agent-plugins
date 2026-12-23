import type { PluginOptions } from 'claude-code'

import type {
  Issue,
  Label,
  MergeRequest,
  MergeRequestPages,
  ModelKey,
  Models,
  Pipeline,
  PipelineState,
  Roles,
  TrackerName,
} from '../types'
import { DEFAULT_MODELS, DEFAULT_RETRO_MODEL, SESSION } from './model'

// A failure whose message is what the pane and the summary row show.
export class Problem extends Error {}

// A source's answer, or its failure worded for the pane.
export type Outcome<T> = { ok: true; value: T } | { ok: false; error: string }

// Each source answers or fails on its own; only the project's failure fails the fetch.
export type Fetched = {
  project: string
  defaultBranch: string
  issues: Outcome<{ issues: Issue[]; labels: Label[] }>
  // only the open ones: merged and closed load a page at a time, on demand
  mergeRequests: Outcome<MergeRequest[]>
  // the latest of every branch, newest first
  pipelines: Outcome<Pipeline[]>
}

// One page of merged or closed merge requests, newest first.
export type Page = { items: MergeRequest[]; hasMore: boolean }
export const PAGE_SIZE = 20
// shortcut: the latest pipelines only, with no paging or branch filter; add them if 20 proves too few
export const PIPELINE_LIMIT = 20

// The CLI is the one the command ran, so a git push is not shown as the tracker's.
export type Recognized = { trigger: string; cli: string }

// Runs a program in the session's folder, as $.process.run does: rejects when it cannot start or times out.
export type Run = (argv: string[]) => Promise<{ exitCode: number; stdout: string; stderr: string }>

// One tracker, behind which the pane does not know which it is.
export type Driver = {
  name: TrackerName
  cli: string
  // Rejects with a Problem when the project does not answer.
  fetch: (run: Run) => Promise<Fetched>
  fetchPage: (run: Run, filter: MergeRequestPages['filter'], page: number) => Promise<Page>
  // Merges at the head commit the item was read at, with the repo's own settings; rejects with a Problem when refused.
  merge: (run: Run, one: MergeRequest) => Promise<void>
  // When an agent's Bash command touches issues, merge requests, pipelines or the remote, else undefined.
  recognize: (command: string) => Recognized | undefined
}

// A failure's words for the pane: a Problem's own, anything else named after the CLI.
export const wordOf = (err: unknown, cli: string) =>
  err instanceof Problem ? err.message : `${cli} failed: ${String(err)}`

const settle = async <T>(cli: string, work: Promise<T>): Promise<Outcome<T>> => {
  try {
    return { ok: true, value: await work }
  } catch (err) {
    return { ok: false, error: wordOf(err, cli) }
  }
}

// Runs one tracker CLI for JSON; its failures become Problems worded for that tracker.
const jsonCli = (cli: string, tracker: string) => {
  const explain = (stderr: string): string => {
    if (/not a git repository|none of the git remotes|no git remotes?\b/i.test(stderr))
      return `No ${tracker} remote in this folder.`
    if (/\b401\b|unauthori[sz]ed|bad credentials|not authenticated|not logged in|auth login/i.test(stderr))
      return `${cli} is not logged in: run ${cli} auth login.`
    const said = stderr
      .split('\n')
      .map(line => line.trim())
      .filter(line => line !== '' && line !== 'ERROR')
      .join(' ')
    return `${tracker} API error: ${said.slice(0, 160) || `${cli} failed.`}`
  }

  // denied words a 401 that means a missing permission, not a missing login
  return async (run: Run, args: string[], denied?: string): Promise<unknown> => {
    let ran
    try {
      ran = await run([cli, ...args])
    } catch (err) {
      // run rejects when the CLI cannot start, or is still running at the timeout
      throw new Problem(
        /time/i.test(String(err))
          ? `${tracker} API error: ${cli} did not answer in time.`
          : `${cli} is not installed (or not on PATH).`,
      )
    }
    if (ran.exitCode !== 0) {
      const said = ran.stderr || ran.stdout
      if (denied !== undefined && /\b401\b/.test(said)) throw new Problem(`${tracker} API error: ${denied}`)
      throw new Problem(explain(said))
    }
    try {
      return JSON.parse(ran.stdout)
    } catch {
      throw new Problem(`${tracker} API error: ${cli} did not answer JSON.`)
    }
  }
}

// git running one of these verbs, after git's global options (-C dir, --no-pager).
export const gitRunning = (verbs: string) =>
  new RegExp(`\\bgit(?:\\s+-[Cc]\\s+\\S+|\\s+--?[\\w-]+(?:=\\S+)?)*\\s+(?:${verbs})\\b`)
const PUSH = gitRunning('push')

// `<cli> issue|<noun> <verb>`, `<cli> api` on an issues, merge requests or pipelines endpoint, or git push (a new or moved merge request).
const recognizer =
  (cli: string, nouns: string[], endpoint: RegExp) =>
  (command: string): Recognized | undefined => {
    const hit = new RegExp(`\\b${cli}\\s+((?:${['issue', ...nouns].join('|')})(?:\\s+[a-z]+)?|api)\\b`).exec(command)
    if (hit && (hit[1] !== 'api' || /\bissues\b/.test(command) || endpoint.test(command)))
      return { trigger: `after ${cli} ${hit[1]}`, cli }
    return PUSH.test(command) ? { trigger: 'after git push', cli: 'git' } : undefined
  }

// GitLab links a merge request to an issue by its branch: 5-fix-crash closes #5.
const issueOfBranch = (branch: string) => {
  const hit = /^(\d+)-/.exec(branch)
  return hit ? Number(hit[1]) : null
}

// An unknown word maps to waiting and keeps the word, so a state the tracker adds is never hidden.
const stateOf =
  (states: Record<string, PipelineState>, plain: string[]) =>
  (word: string): Pick<Pipeline, 'state' | 'trackerState'> => {
    const state = Object.hasOwn(states, word) ? states[word]! : 'waiting'
    return { state, trackerState: plain.includes(word) || word === state ? null : word }
  }

const withHash = (color: string) => (color.startsWith('#') ? color : `#${color}`)
const labelsOf = (list: unknown): Label[] =>
  (list as Label[]).map(({ name, color }) => ({ name, color: withHash(color) }))

// What a call of its own tells about an open merge request, so the list never waits on it to be right.
type Detail = Pick<MergeRequest, 'number' | 'sha'> & Partial<Pick<MergeRequest, 'ci' | 'canMerge'>>

// A failed call adds nothing; one that saw another head commit does not speak of the listed one.
const withDetails = (list: Outcome<MergeRequest[]>, calls: Outcome<Detail[]>[]): Outcome<MergeRequest[]> => {
  if (!list.ok) return list
  const details = calls.flatMap(one => (one.ok ? one.value : []))
  const add = (one: MergeRequest) =>
    details
      .filter(it => it.number === one.number && it.sha === one.sha)
      .reduce<MergeRequest>((all, it) => ({ ...all, ...it }), one)
  return { ok: true, value: list.value.map(add) }
}

type GitlabIssue = { iid: number; title: string; labels: string[]; updated_at: string }
type GitlabMergeRequest = {
  iid: number
  title: string
  web_url: string
  draft: boolean
  has_conflicts: boolean
  source_branch: string
  sha: string
  author: { username: string } | null
  updated_at: string
}

const fromGitlab = (list: unknown): MergeRequest[] =>
  (list as GitlabMergeRequest[]).map(one => ({
    number: one.iid,
    title: one.title,
    url: one.web_url,
    draft: one.draft,
    conflicts: one.has_conflicts,
    sourceBranch: one.source_branch,
    author: one.author?.username ?? '',
    updatedAt: one.updated_at,
    issue: issueOfBranch(one.source_branch),
    sha: one.sha,
    ci: null,
    canMerge: false,
  }))

type GitlabPipeline = {
  id: number
  status: string
  ref: string
  web_url: string
  created_at: string
  updated_at: string | null
}

const gitlabState = stateOf(
  {
    running: 'running',
    preparing: 'running',
    created: 'waiting',
    waiting_for_resource: 'waiting',
    pending: 'waiting',
    manual: 'waiting',
    scheduled: 'waiting',
    success: 'passed',
    failed: 'failed',
    canceled: 'canceled',
    skipped: 'skipped',
  },
  ['running', 'success', 'failed', 'canceled', 'skipped'],
)

// GitLab's pipeline list names neither the workflow nor the commit.
const fromGitlabPipelines = (list: unknown): Pipeline[] =>
  (list as GitlabPipeline[]).map(one => ({
    id: one.id,
    url: one.web_url,
    ...gitlabState(one.status),
    branch: one.ref,
    updatedAt: one.updated_at ?? one.created_at,
    workflow: null,
    commit: null,
  }))

const GITLAB_DETAILS = `query($path: ID!) {
  project(fullPath: $path) {
    mergeRequests(state: opened, sort: CREATED_DESC, first: 100) {
      nodes { iid diffHeadSha headPipeline { status } detailedMergeStatus userPermissions { canMerge } }
    }
  }
}`
type GitlabDetail = {
  iid: string
  diffHeadSha: string
  headPipeline: { status: string } | null
  detailedMergeStatus: string
  userPermissions: { canMerge: boolean }
}

const fromGitlabDetails = (answer: unknown): Detail[] =>
  (answer as { data: { project: { mergeRequests: { nodes: GitlabDetail[] } } } }).data.project.mergeRequests.nodes.map(
    one => ({
      number: Number(one.iid),
      sha: one.diffHeadSha,
      // GraphQL shouts the states the REST list whispers
      ci: one.headPipeline && gitlabState(one.headPipeline.status.toLowerCase()).state,
      canMerge: one.detailedMergeStatus === 'MERGEABLE' && one.userPermissions.canMerge,
    }),
  )

const glab = jsonCli('glab', 'GitLab')
const gitlab: Driver = {
  name: 'gitlab',
  cli: 'glab',
  recognize: recognizer('glab', ['mr', 'ci', 'pipeline'], /\b(?:merge_requests|pipelines)\b/),
  fetch: async run => {
    // shortcut: only the first 100 open issues, labels and merge requests, add paging when a project outgrows it
    const [project, issues, mergeRequests, pipelines, details] = await Promise.all([
      glab(run, ['api', 'projects/:id']),
      settle(
        'glab',
        Promise.all([
          glab(run, ['api', 'projects/:id/issues?state=opened&per_page=100']),
          glab(run, ['api', 'projects/:id/labels?per_page=100']),
        ]).then(([issues, labels]) => ({
          issues: (issues as GitlabIssue[]).map(one => ({
            number: one.iid,
            title: one.title,
            labels: one.labels,
            updatedAt: one.updated_at,
          })),
          labels: labelsOf(labels),
        })),
      ),
      settle('glab', glab(run, ['api', 'projects/:id/merge_requests?state=opened&per_page=100']).then(fromGitlab)),
      settle(
        'glab',
        glab(run, ['api', `projects/:id/pipelines?order_by=id&sort=desc&per_page=${PIPELINE_LIMIT}`]).then(
          fromGitlabPipelines,
        ),
      ),
      // the REST list tells no pipeline
      settle(
        'glab',
        glab(run, ['api', 'graphql', '-F', 'path=:fullpath', '-f', `query=${GITLAB_DETAILS}`]).then(fromGitlabDetails),
      ),
    ])
    const { name, default_branch } = project as { name: string; default_branch: string }
    return {
      project: name,
      defaultBranch: default_branch,
      issues,
      mergeRequests: withDetails(mergeRequests, [details]),
      pipelines,
    }
  },
  fetchPage: async (run, filter, page) => {
    const items = fromGitlab(
      await glab(run, [
        'api',
        `projects/:id/merge_requests?state=${filter}&order_by=updated_at&sort=desc&per_page=${PAGE_SIZE}&page=${page}`,
      ]),
    )
    // shortcut: a full page counts as more, so exactly 20·n leaves one Show more that adds none; read X-Next-Page if it matters
    return { items, hasMore: items.length === PAGE_SIZE }
  },
  merge: async (run, one) => {
    // no squash or branch removal parameter: the project's and the merge request's settings apply
    await glab(
      run,
      ['api', `projects/:id/merge_requests/${one.number}/merge`, '-X', 'PUT', '-f', `sha=${one.sha}`],
      '401 Unauthorized, you may not merge it.',
    )
  },
}

type GithubIssue = { number: number; title: string; labels: { name: string }[]; updatedAt: string }
type GithubPullRequest = {
  number: number
  title: string
  url: string
  isDraft: boolean
  mergeable: string
  headRefName: string
  headRefOid: string
  author: { login: string } | null
  updatedAt: string
  closingIssuesReferences: { number: number; url: string }[]
}
// No statusCheckRollup here: gh expands it to every job, and GitHub answers 502 on a busy repo.
const PR_FIELDS = 'number,title,url,isDraft,mergeable,headRefName,headRefOid,author,updatedAt,closingIssuesReferences'

const fromGithub = (list: unknown): MergeRequest[] =>
  (list as GithubPullRequest[]).map(one => ({
    number: one.number,
    title: one.title,
    url: one.url,
    draft: one.isDraft,
    conflicts: one.mergeable === 'CONFLICTING',
    sourceBranch: one.headRefName,
    author: one.author?.login ?? '',
    updatedAt: one.updatedAt,
    // a reference to another repo's issue would match a local number by chance
    issue:
      one.closingIssuesReferences.find(ref => ref.url.startsWith(one.url.replace(/\/pull\/\d+$/, '/issues/')))
        ?.number ?? null,
    sha: one.headRefOid,
    ci: null,
    canMerge: false,
  }))

type GithubRun = {
  databaseId: number
  status: string
  conclusion: string
  headBranch: string
  url: string
  workflowName: string
  displayTitle: string
  createdAt: string
  updatedAt: string
}
const RUN_FIELDS = 'databaseId,status,conclusion,headBranch,url,workflowName,displayTitle,createdAt,updatedAt'

const githubState = stateOf(
  {
    in_progress: 'running',
    queued: 'waiting',
    waiting: 'waiting',
    pending: 'waiting',
    requested: 'waiting',
    success: 'passed',
    failure: 'failed',
    timed_out: 'failed',
    startup_failure: 'failed',
    action_required: 'failed',
    cancelled: 'canceled',
    skipped: 'skipped',
    neutral: 'skipped',
    stale: 'skipped',
  },
  ['in_progress', 'success', 'failure', 'cancelled', 'skipped'],
)

// A run's status says how far it got; once completed, its conclusion says how it ended.
const fromGithubRuns = (list: unknown): Pipeline[] =>
  (list as GithubRun[]).map(one => ({
    id: one.databaseId,
    url: one.url,
    ...githubState(one.status === 'completed' ? one.conclusion : one.status),
    branch: one.headBranch,
    updatedAt: one.updatedAt || one.createdAt,
    workflow: one.workflowName || null,
    commit: one.displayTitle || null,
  }))

// One state for all the checks of a commit, however many ran.
const rollupState = stateOf(
  { success: 'passed', failure: 'failed', error: 'failed', pending: 'running', expected: 'running' },
  [],
)
const GITHUB_CI = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, orderBy: { field: CREATED_AT, direction: DESC }, first: 100) {
      nodes { number headRefOid statusCheckRollup { state } }
    }
  }
}`
type GithubCi = { number: number; headRefOid: string; statusCheckRollup: { state: string } | null }

const fromGithubCi = (answer: unknown): Detail[] =>
  (answer as { data: { repository: { pullRequests: { nodes: GithubCi[] } } } }).data.repository.pullRequests.nodes.map(
    one => ({
      number: one.number,
      sha: one.headRefOid,
      ci: one.statusCheckRollup && rollupState(one.statusCheckRollup.state.toLowerCase()).state,
    }),
  )

// shortcut: GitHub takes seconds to tell mergeStateStatus, so only the 20 newest get a Merge button; page it if older ones need one
const GITHUB_MERGE_STATE = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    viewerPermission
    pullRequests(states: OPEN, orderBy: { field: CREATED_AT, direction: DESC }, first: 20) {
      nodes { number headRefOid isDraft mergeStateStatus }
    }
  }
}`
type GithubMergeState = {
  viewerPermission: string | null
  pullRequests: { nodes: { number: number; headRefOid: string; isDraft: boolean; mergeStateStatus: string }[] }
}
const MERGEABLE = ['CLEAN', 'HAS_HOOKS', 'UNSTABLE']
const MERGERS = ['WRITE', 'MAINTAIN', 'ADMIN']

const fromGithubMergeState = (answer: unknown): Detail[] => {
  const { viewerPermission, pullRequests } = (answer as { data: { repository: GithubMergeState } }).data.repository
  const isMerger = viewerPermission !== null && MERGERS.includes(viewerPermission)
  return pullRequests.nodes.map(one => ({
    number: one.number,
    sha: one.headRefOid,
    canMerge: isMerger && !one.isDraft && MERGEABLE.includes(one.mergeStateStatus),
  }))
}

// gh's closed state holds the merged ones too: is:unmerged keeps those closed without merge.
const SEARCH: Record<MergeRequestPages['filter'], string> = {
  merged: 'sort:updated-desc',
  closed: 'is:unmerged sort:updated-desc',
}

const gh = jsonCli('gh', 'GitHub')
// gh fills {owner} and {repo} with the repo it finds from the remote, as its own commands do.
const ghQuery = (run: Run, query: string) =>
  gh(run, ['api', 'graphql', '-F', 'owner={owner}', '-F', 'name={repo}', '-f', `query=${query}`])
const github: Driver = {
  name: 'github',
  cli: 'gh',
  recognize: recognizer('gh', ['pr', 'run'], /\b(?:pulls|actions\/runs)\b/),
  fetch: async run => {
    // gh issue list, unlike the REST issues endpoint, leaves pull requests out.
    // shortcut: only the first 100 open issues, labels and pull requests, add paging when a repo outgrows it
    const [project, issues, mergeRequests, pipelines, ci, mergeState] = await Promise.all([
      gh(run, ['repo', 'view', '--json', 'name,defaultBranchRef']),
      settle(
        'gh',
        Promise.all([
          gh(run, ['issue', 'list', '--state', 'open', '--limit', '100', '--json', 'number,title,labels,updatedAt']),
          gh(run, ['label', 'list', '--limit', '100', '--json', 'name,color']),
        ]).then(([issues, labels]) => ({
          issues: (issues as GithubIssue[]).map(one => ({
            number: one.number,
            title: one.title,
            labels: one.labels.map(label => label.name),
            updatedAt: one.updatedAt,
          })),
          labels: labelsOf(labels),
        })),
      ),
      settle('gh', gh(run, ['pr', 'list', '--state', 'open', '--limit', '100', '--json', PR_FIELDS]).then(fromGithub)),
      // gh run list answers the newest first, of every branch
      settle(
        'gh',
        gh(run, ['run', 'list', '--limit', String(PIPELINE_LIMIT), '--json', RUN_FIELDS]).then(fromGithubRuns),
      ),
      settle('gh', ghQuery(run, GITHUB_CI).then(fromGithubCi)),
      settle('gh', ghQuery(run, GITHUB_MERGE_STATE).then(fromGithubMergeState)),
    ])
    const { name, defaultBranchRef } = project as { name: string; defaultBranchRef: { name: string } }
    return {
      project: name,
      defaultBranch: defaultBranchRef.name,
      issues,
      mergeRequests: withDetails(mergeRequests, [ci, mergeState]),
      pipelines,
    }
  },
  fetchPage: async (run, filter, page) => {
    // gh pr list has no offset: it asks for every page so far, and one more item to tell whether more follow.
    // shortcut: page n refetches the n-1 before it, switch to GraphQL cursors if long histories get slow
    const end = PAGE_SIZE * page
    const all = fromGithub(
      await gh(run, [
        'pr',
        'list',
        '--state',
        filter,
        '--search',
        SEARCH[filter],
        '--limit',
        String(end + 1),
        '--json',
        PR_FIELDS,
      ]),
    )
    return { items: all.slice(end - PAGE_SIZE, end), hasMore: all.length > end }
  },
  merge: async (run, one) => {
    // not gh pr merge, which can turn on auto-merge instead of merging
    const { viewerDefaultMergeMethod } = (await gh(run, ['repo', 'view', '--json', 'viewerDefaultMergeMethod'])) as {
      viewerDefaultMergeMethod: string
    }
    await gh(run, [
      'api',
      `repos/{owner}/{repo}/pulls/${one.number}/merge`,
      '-X',
      'PUT',
      '-f',
      `sha=${one.sha}`,
      '-f',
      `merge_method=${viewerDefaultMergeMethod.toLowerCase()}`,
    ])
  },
}

const DRIVERS: Record<TrackerName, Driver> = { github, gitlab }

export type Config = { tracker: 'auto' | TrackerName; roles: Roles; models: Models; retroModel: string }

export const DEFAULT_ROLES: Roles = {
  needsTriage: 'needs-triage',
  readyForAgent: 'ready-for-agent',
  readyForHuman: 'ready-for-human',
  wayfinderMap: 'wayfinder:map',
}

// Each role's option key in the manifest's userConfig.
const ROLE_OPTIONS: Record<keyof Roles, string> = {
  needsTriage: 'needsTriageLabel',
  readyForAgent: 'readyForAgentLabel',
  readyForHuman: 'readyForHumanLabel',
  wayfinderMap: 'wayfinderMapLabel',
}

// Each Action's own model option.
const MODEL_OPTIONS: Record<ModelKey, string> = {
  triage: 'triageModel',
  implement: 'implementModel',
  wayfind: 'wayfindModel',
  newIssue: 'newIssueModel',
}

// This plugin's entry in one source's pluginConfigs: installed as issues@<marketplace>, issues@inline by --plugin-dir.
const ownOptions = (pluginConfigs: unknown): Record<string, unknown> | undefined => {
  if (typeof pluginConfigs !== 'object' || pluginConfigs === null) return undefined
  const [, entry] = Object.entries(pluginConfigs).find(([key]) => key === 'issues' || key.startsWith('issues@')) ?? []
  const options = (entry as { options?: unknown } | undefined)?.options
  return typeof options === 'object' && options !== null ? (options as Record<string, unknown>) : undefined
}

// Later sources win; the options the module loaded with count only when no source has any, so a removed one falls back to its default.
export const resolveConfig = (sources: unknown[], loaded: PluginOptions): Config => {
  const own = sources.map(ownOptions).filter(one => one !== undefined)
  const options: Record<string, unknown> = own.length > 0 ? Object.assign({}, ...own) : loaded
  const text = (key: string, fallback: string) => {
    const value = options[key]
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback
  }
  const tracker = text('tracker', 'auto')
  const roles = { ...DEFAULT_ROLES }
  for (const role of Object.keys(ROLE_OPTIONS) as (keyof Roles)[])
    roles[role] = text(ROLE_OPTIONS[role], DEFAULT_ROLES[role])
  const models = { ...DEFAULT_MODELS, isOffered: options.modelPicker !== false }
  models.default = text('defaultModel', DEFAULT_MODELS.default)
  for (const key of Object.keys(MODEL_OPTIONS) as (keyof typeof MODEL_OPTIONS)[])
    models[key] = text(MODEL_OPTIONS[key], models.default)
  const retroModel = text('retroModel', DEFAULT_RETRO_MODEL)
  return {
    tracker: tracker in DRIVERS ? (tracker as TrackerName) : 'auto',
    roles,
    models,
    // a fork has no session model to keep: session counts as unset
    retroModel: retroModel === SESSION ? DEFAULT_RETRO_MODEL : retroModel,
  }
}

// The host of a remote URL, scp-like (git@host:path) or with a scheme.
const hostOf = (url: string): string | undefined => {
  const withScheme = /^[a-z][\w+.-]*:\/\/(?:[^@/]+@)?([^/:]+)/i.exec(url)
  if (withScheme) return withScheme[1]!.toLowerCase()
  return /^(?:[^@/]+@)?([^/:]+):/.exec(url)?.[1]?.toLowerCase()
}

export type Remote = { name: string; url: string }

// The remote the tracker is detected from and git fetches: origin, else the first; undefined with none or outside git.
export const remoteOf = async (run: Run): Promise<Remote | undefined> => {
  try {
    const ran = await run(['git', 'remote', '-v'])
    if (ran.exitCode !== 0) return undefined
    const remotes = ran.stdout
      .split('\n')
      .map(line => line.split(/\s+/))
      .filter(([name, url]) => name && url)
    const picked = remotes.find(([name]) => name === 'origin') ?? remotes[0]
    return picked && { name: picked[0]!, url: picked[1]! }
  } catch {
    return undefined
  }
}

const remoteHost = async (run: Run): Promise<string | undefined> => {
  const remote = await remoteOf(run)
  return remote && hostOf(remote.url)
}

// auto: GitHub for a github.com remote, GitLab otherwise (GitLab may be self-hosted).
export const resolveDriver = async (tracker: Config['tracker'], run: Run): Promise<Driver> => {
  if (tracker !== 'auto') return DRIVERS[tracker]
  return (await remoteHost(run)) === 'github.com' ? github : gitlab
}
