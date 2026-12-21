export type Issue = { iid: number; title: string; labels: string[]; updatedAt: string }
export type Label = { name: string; color: string }
export type Snapshot = {
  project: string
  // null until the first successful refresh
  issues: Issue[] | null
  labels: Label[]
  // iids not in the previous successful refresh
  newIids: number[]
  // time of the last refresh, 0 before any
  at: number
  trigger: string
  error: string | null
}

declare module 'claude-code' {
  interface PluginState {
    'gitlab-issues': {
      snapshot: Shaped<Snapshot>
      filter: string | null
      nextCheckAt: number
      // tool_use_ids of the Bash calls whose glab command triggered a refresh
      detected: string[]
      // iid of the card asking to confirm its action, null when none asks
      confirming: number | null
    }
  }
}
