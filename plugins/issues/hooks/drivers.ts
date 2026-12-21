import type { PluginOptions } from 'claude-code'

import type { Issue, Label, Roles, TrackerName } from '../types'

// A failure whose message is what the pane and the summary row show.
export class Problem extends Error {}

export type Fetched = { project: string; defaultBranch: string; issues: Issue[]; labels: Label[] }

// Runs a program in the session's folder, as $.process.run does: rejects when it cannot start or times out.
export type Run = (argv: string[]) => Promise<{ exitCode: number; stdout: string; stderr: string }>

// One tracker, behind which the pane does not know which it is.
export type Driver = {
  name: TrackerName
  cli: string
  fetch: (run: Run) => Promise<Fetched>
  // The trigger text when an agent's Bash command touches issues, else undefined.
  recognize: (command: string) => string | undefined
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

  return async (run: Run, args: string[]): Promise<unknown> => {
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
    if (ran.exitCode !== 0) throw new Problem(explain(ran.stderr || ran.stdout))
    try {
      return JSON.parse(ran.stdout)
    } catch {
      throw new Problem(`${tracker} API error: ${cli} did not answer JSON.`)
    }
  }
}

// `<cli> issue <verb>`, or `<cli> api` on an issues endpoint.
const recognizer = (cli: string) => (command: string) => {
  const hit = new RegExp(`\\b${cli}\\s+(issue(?:\\s+[a-z]+)?|api)\\b`).exec(command)
  if (!hit || (hit[1] === 'api' && !/\bissues\b/.test(command))) return undefined
  return `after ${cli} ${hit[1]}`
}

const withHash = (color: string) => (color.startsWith('#') ? color : `#${color}`)

type GitlabIssue = { iid: number; title: string; labels: string[]; updated_at: string }

const glab = jsonCli('glab', 'GitLab')
const gitlab: Driver = {
  name: 'gitlab',
  cli: 'glab',
  recognize: recognizer('glab'),
  fetch: async run => {
    // shortcut: only the first 100 open issues and labels, add paging when a project outgrows it
    const [project, issues, labels] = await Promise.all([
      glab(run, ['api', 'projects/:id']),
      glab(run, ['api', 'projects/:id/issues?state=opened&per_page=100']),
      glab(run, ['api', 'projects/:id/labels?per_page=100']),
    ])
    const { name, default_branch } = project as { name: string; default_branch: string }
    return {
      project: name,
      defaultBranch: default_branch,
      issues: (issues as GitlabIssue[]).map(one => ({
        number: one.iid,
        title: one.title,
        labels: one.labels,
        updatedAt: one.updated_at,
      })),
      labels: (labels as Label[]).map(({ name, color }) => ({ name, color: withHash(color) })),
    }
  },
}

type GithubIssue = { number: number; title: string; labels: { name: string }[]; updatedAt: string }

const gh = jsonCli('gh', 'GitHub')
const github: Driver = {
  name: 'github',
  cli: 'gh',
  recognize: recognizer('gh'),
  fetch: async run => {
    // gh issue list, unlike the REST issues endpoint, leaves pull requests out.
    // shortcut: only the first 100 open issues and labels, add paging when a repo outgrows it
    const [project, issues, labels] = await Promise.all([
      gh(run, ['repo', 'view', '--json', 'name,defaultBranchRef']),
      gh(run, ['issue', 'list', '--state', 'open', '--limit', '100', '--json', 'number,title,labels,updatedAt']),
      gh(run, ['label', 'list', '--limit', '100', '--json', 'name,color']),
    ])
    const { name, defaultBranchRef } = project as { name: string; defaultBranchRef: { name: string } }
    return {
      project: name,
      defaultBranch: defaultBranchRef.name,
      issues: (issues as GithubIssue[]).map(one => ({
        number: one.number,
        title: one.title,
        labels: one.labels.map(label => label.name),
        updatedAt: one.updatedAt,
      })),
      labels: (labels as Label[]).map(({ name, color }) => ({ name, color: withHash(color) })),
    }
  },
}

const DRIVERS: Record<TrackerName, Driver> = { github, gitlab }

export type Config = { tracker: 'auto' | TrackerName; roles: Roles }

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

// This plugin's entry in the merged settings: installed as issues@<marketplace>, issues@inline by --plugin-dir.
const ownOptions = (pluginConfigs: unknown): Record<string, unknown> | undefined => {
  if (typeof pluginConfigs !== 'object' || pluginConfigs === null) return undefined
  const [, entry] =
    Object.entries(pluginConfigs).find(([key]) => key === 'issues' || key.startsWith('issues@')) ?? []
  const options = (entry as { options?: unknown } | undefined)?.options
  return typeof options === 'object' && options !== null ? (options as Record<string, unknown>) : undefined
}

// The plugin's entry in the merged settings when there is one, so a removed option falls back to its default;
// else the options the module loaded with.
export const resolveConfig = (pluginConfigs: unknown, loaded: PluginOptions): Config => {
  const options: Record<string, unknown> = ownOptions(pluginConfigs) ?? loaded
  const text = (key: string, fallback: string) => {
    const value = options[key]
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback
  }
  const tracker = text('tracker', 'auto')
  const roles = { ...DEFAULT_ROLES }
  for (const role of Object.keys(ROLE_OPTIONS) as (keyof Roles)[])
    roles[role] = text(ROLE_OPTIONS[role], DEFAULT_ROLES[role])
  return { tracker: tracker in DRIVERS ? (tracker as TrackerName) : 'auto', roles }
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
