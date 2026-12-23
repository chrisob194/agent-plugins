export type Issue = { number: number; title: string; labels: string[]; updatedAt: string }
// A merge request on either tracker, in the tracker-neutral words of GLOSSARY.md.
export type MergeRequest = {
  number: number
  title: string
  url: string
  draft: boolean
  conflicts: boolean
  sourceBranch: string
  author: string
  updatedAt: string
  // the issue it closes: GitHub's first closing reference in this repo, GitLab's <iid>- branch prefix; null when none
  issue: number | null
  // the head commit the item was read at
  sha: string
  // the CI of the head commit; null when none ran, when the tracker did not tell, and once merged or closed
  ci: PipelineState | null
  // the tracker says it can be merged now, and by this user; false when it did not tell, and once merged or closed
  canMerge: boolean
}
// open loads with every refresh; merged and closed a page at a time, on demand.
export type MergeRequestFilter = 'open' | 'merged' | 'closed'
// Kept in state, so the pages already loaded survive a refresh.
export type MergeRequestPages = {
  filter: 'merged' | 'closed'
  items: MergeRequest[]
  hasMore: boolean
  isLoading: boolean
  error: string | null
}
// The six states the pane knows; each driver maps its tracker's own words onto them.
export type PipelineState = 'running' | 'waiting' | 'passed' | 'failed' | 'canceled' | 'skipped'
// A pipeline on either tracker (a workflow run on GitHub), in the tracker-neutral words of GLOSSARY.md.
export type Pipeline = {
  id: number
  url: string
  state: PipelineState
  // the tracker's own word when it says more than state (manual, timed_out, or one the driver does not know); else null
  trackerState: string | null
  branch: string
  // the last update, or the creation when the tracker gives no update
  updatedAt: string
  // GitHub's list names them, GitLab's does not: null there
  workflow: string | null
  commit: string | null
}
export type Tab = 'issues' | 'mergeRequests' | 'pipelines'
// color is #rrggbb, whatever the tracker answers
export type Label = { name: string; color: string }
export type TrackerName = 'github' | 'gitlab'
// The label strings of the triage roles, from the plugin's options.
export type Roles = {
  needsTriage: string
  readyForAgent: string
  readyForHuman: string
  wayfinderMap: string
}
// What a confirm row asks about: a card's issue by its number, a merge request (on GitLab an issue can have the same number), or a toolbar button's Action.
export type ConfirmTarget = number | `mr:${number}` | 'new-issue' | 'retro'
// The model each Action's picker starts from, from the plugin's options: an alias, a full id, or session.
export type Models = {
  // false: no picker, and Actions run on the session's model
  isOffered: boolean
  // where an Action with no option of its own starts
  default: string
  triage: string
  implement: string
  wayfind: string
  newIssue: string
}
// The entries of the Actions that have a model option of their own.
export type ModelKey = Exclude<keyof Models, 'isOffered' | 'default'>
export type Snapshot = {
  project: string
  // null until the first successful refresh
  issues: Issue[] | null
  labels: Label[]
  // numbers not in the previous successful refresh
  newNumbers: number[]
  // time of the last refresh, 0 before any
  at: number
  trigger: string
  // a failure that leaves no project: the whole pane shows it
  error: string | null
  // a failure of the issues (or labels) call while the project answered; the Issues tab shows it
  issuesError: string | null
  // the open ones, null until the first successful refresh
  mergeRequests: MergeRequest[] | null
  // a failure of the merge requests call while the project answered; their tab shows it
  mergeRequestsError: string | null
  // the latest of every branch, newest first; null until the first successful refresh
  pipelines: Pipeline[] | null
  // a failure of the pipelines call while the project answered; their tab shows it
  pipelinesError: string | null
  // as resolved at the last refresh
  roles: Roles
  models: Models
  // the model a forked retro runs on: an alias or a full id
  retroModel: string
  // null before the first refresh
  tracker: TrackerName | null
  // the repo's default branch, from the tracker; null until a refresh answers it
  defaultBranch: string | null
}
// How far the local default branch is ahead of and behind the remote's, as last fetched.
export type Drift = { ahead: number; behind: number }
// The local git state the branch indicator draws.
export type BranchState = {
  // the remote git fetches from: origin, else the first
  remote: string
  defaultBranch: string
  // the checked-out branch, HEAD when detached
  branch: string
  // tracked changes in the working tree; untracked files do not count
  dirty: boolean
  // null when the local or the remote-tracking default branch is missing
  drift: Drift | null
}

declare module 'claude-code' {
  interface PluginState {
    issues: {
      snapshot: Shaped<Snapshot>
      filter: string | null
      nextCheckAt: number
      // tool_use_ids of the Bash calls whose tracker command triggered a refresh, with that CLI
      detected: { id: string; cli: string }[]
      // whose confirm row is open, null when none is
      confirming: ConfirmTarget | null
      // the model picked in that row, null until one is
      pickedModel: string | null
      // null outside a git repo, without a remote, or before the default branch is known
      branch: BranchState | null
      tab: Tab
      mergeRequestFilter: MergeRequestFilter
      // null until merged or closed is opened
      pages: MergeRequestPages | null
      // the toolbar button holding the keyboard focus, null when none does
      focusedButton: string | null
    }
  }
}
