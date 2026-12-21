export type Issue = { number: number; title: string; labels: string[]; updatedAt: string }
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
  error: string | null
  // as resolved at the last refresh
  roles: Roles
  // null before the first refresh
  tracker: TrackerName | null
}

declare module 'claude-code' {
  interface PluginState {
    issues: {
      snapshot: Shaped<Snapshot>
      filter: string | null
      nextCheckAt: number
      // tool_use_ids of the Bash calls whose tracker command triggered a refresh, with that CLI
      detected: { id: string; cli: string }[]
      // number of the card asking to confirm its action, null when none asks
      confirming: number | null
    }
  }
}
