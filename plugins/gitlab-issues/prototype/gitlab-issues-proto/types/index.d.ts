export type Issue = { iid: number; title: string; labels: string[]; updatedAt: string }
export type Label = { name: string; color: string }
export type Data = { project: string; issues: Issue[]; labels: Label[]; isFixture: boolean; note: string }

declare module 'claude-code' {
  interface PluginState {
    'gitlab-issues-proto': {
      data: Data | null
      variant: string
      filter: string | null
      caps: number
    }
  }
}
