import type { BranchState, Drift } from '../types'
import { gitRunning, remoteOf } from './drivers'
import type { Run } from './drivers'

type Ran = Awaited<ReturnType<Run>>

// A git that cannot start or times out answers as a failed run.
const git = async (run: Run, ...args: string[]): Promise<Ran> => {
  try {
    return await run(['git', ...args])
  } catch (err) {
    return { exitCode: -1, stdout: '', stderr: String(err) }
  }
}

// git's complaint on one line, for a toast.
const said = (ran: Ran) =>
  ran.stderr
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '')
    .join(' ')
    .slice(0, 200) || `exit code ${ran.exitCode}`

// The local default branch against the remote-tracking one, as last fetched; null when either is missing.
const driftOf = async (run: Run, remote: string, defaultBranch: string): Promise<Drift | null> => {
  const ran = await git(run, 'rev-list', '--left-right', '--count', `${defaultBranch}...${remote}/${defaultBranch}`)
  if (ran.exitCode !== 0) return null
  const [ahead, behind] = ran.stdout.trim().split(/\s+/).map(Number)
  return Number.isInteger(ahead) && Number.isInteger(behind) ? { ahead: ahead!, behind: behind! } : null
}

// The local state, never fetching; null outside a git repo, without a remote, or when git cannot tell.
export const readBranch = async (run: Run, defaultBranch: string): Promise<BranchState | null> => {
  const remote = await remoteOf(run)
  if (!remote) return null
  const [head, status, drift] = await Promise.all([
    git(run, 'rev-parse', '--abbrev-ref', 'HEAD'),
    // untracked files neither show nor block an Action
    git(run, 'status', '--porcelain', '--untracked-files=no'),
    driftOf(run, remote.name, defaultBranch),
  ])
  if (head.exitCode !== 0 || status.exitCode !== 0) return null
  return {
    remote: remote.name,
    defaultBranch,
    branch: head.stdout.trim(),
    dirty: status.stdout.trim() !== '',
    drift,
  }
}

// Why the default branch cannot be switched to here, or moved from another branch; undefined when it can.
const heldElsewhere = async (run: Run, { defaultBranch, branch }: BranchState): Promise<string | undefined> => {
  if (branch === defaultBranch) return undefined
  // this worktree is on another branch, so a worktree holding the default branch is another one
  const listed = await git(run, 'worktree', 'list', '--porcelain')
  if (listed.stdout.split('\n').includes(`branch refs/heads/${defaultBranch}`))
    return `${defaultBranch} is checked out in another worktree`
  return undefined
}

// Why the default branch cannot be fast-forwarded here, read after a fetch; undefined when it can.
const blocker = async (run: Run, state: BranchState): Promise<string | undefined> => {
  const { remote, defaultBranch } = state
  const drift = await driftOf(run, remote, defaultBranch)
  if (drift && drift.ahead > 0 && drift.behind > 0)
    return `${defaultBranch} has diverged from ${remote}/${defaultBranch}`
  return heldElsewhere(run, state)
}

// Fast-forward only, so a Pull never rewrites local commits; answers the toast.
export const pull = async (run: Run, defaultBranch: string): Promise<string> => {
  const state = await readBranch(run, defaultBranch)
  if (!state) return 'No git remote in this folder: nothing pulled.'
  const { remote } = state
  const fetched = await git(run, 'fetch', remote)
  if (fetched.exitCode !== 0) return `git fetch ${remote} failed: ${said(fetched)}`
  const reason = await blocker(run, state)
  if (reason !== undefined) return `${reason}: nothing pulled.`
  const ran =
    state.branch === defaultBranch
      ? await git(run, 'merge', '--ff-only', `${remote}/${defaultBranch}`)
      : await git(run, 'fetch', remote, `${defaultBranch}:${defaultBranch}`)
  return ran.exitCode === 0
    ? `Pulled ${defaultBranch} from ${remote}.`
    : `Pulling ${defaultBranch} failed: ${said(ran)}`
}

// Only a git switch, never fetching, pulling or stashing; answers the toast.
export const switchToDefault = async (run: Run, defaultBranch: string): Promise<string> => {
  const state = await readBranch(run, defaultBranch)
  if (!state) return 'No git remote in this folder: nothing switched.'
  if (state.branch === defaultBranch) return `Already on ${defaultBranch}.`
  if (state.dirty) return `Uncommitted changes on ${state.branch}: commit or stash first.`
  const reason = await heldElsewhere(run, state)
  if (reason !== undefined) return `${reason}: nothing switched.`
  const ran = await git(run, 'switch', defaultBranch)
  return ran.exitCode === 0 ? `Switched to ${defaultBranch}.` : `git switch ${defaultBranch} failed: ${said(ran)}`
}

// Alignment, never stashing: the refusal's toast (naming `shown`, the skill), undefined when the skill may run.
export const align = async (run: Run, defaultBranch: string, shown: string): Promise<string | undefined> => {
  const notRun = (reason: string) => `${reason}: ${shown} not run.`
  const failed = (command: string, ran: Ran) => `${command} failed: ${said(ran)}. ${shown} not run.`
  const state = await readBranch(run, defaultBranch)
  if (!state) return notRun('No git remote in this folder')
  const { remote, branch } = state
  const fetched = await git(run, 'fetch', remote)
  if (fetched.exitCode !== 0) return failed(`git fetch ${remote}`, fetched)
  if (state.dirty) return `Uncommitted changes on ${branch}: commit or stash first.`
  const reason = await blocker(run, state)
  if (reason !== undefined) return notRun(reason)
  if (branch !== defaultBranch) {
    const switched = await git(run, 'switch', defaultBranch)
    if (switched.exitCode !== 0) return failed(`git switch ${defaultBranch}`, switched)
  }
  const merged = await git(run, 'merge', '--ff-only', `${remote}/${defaultBranch}`)
  if (merged.exitCode !== 0) return failed(`git merge --ff-only ${remote}/${defaultBranch}`, merged)
  return undefined
}

// Commands that move HEAD, change tracked files or move Drift, after git's global options (-C dir, --no-pager).
// shortcut: aliases and wrappers (gh pr checkout) are missed, the next refresh catches them
const CHANGES_BRANCH = gitRunning('switch|checkout|pull|fetch|merge|rebase|cherry-pick|revert|commit|push|stash|reset')
export const changesBranch = (command: string) => CHANGES_BRANCH.test(command)

export type Tone = 'dim' | 'branch' | 'clean' | 'warn' | 'bad'
export type Piece = { text: string; tone: Tone }

// ⇡ahead, ⇣behind, ⇕ when both; empty when aligned or unknown.
const driftText = (drift: Drift | null) => {
  if (!drift) return ''
  const { ahead, behind } = drift
  if (ahead > 0 && behind > 0) return `⇕⇡${ahead}⇣${behind}`
  return (ahead > 0 ? `⇡${ahead}` : '') + (behind > 0 ? `⇣${behind}` : '')
}

// The Starship-style indicator: `on <glyph> main [!⇣3]`, or `on <glyph> feat/x [!] · main ⇣3` off the default branch.
export const describe = (state: BranchState, glyph: string): Piece[] => {
  const drift = driftText(state.drift)
  const isDefault = state.branch === state.defaultBranch
  const flags = (state.dirty ? '!' : '') + (isDefault ? drift : '')
  const diverged = drift.startsWith('⇕')
  const pieces: Piece[] = [
    { text: 'on ', tone: 'dim' },
    { text: `${glyph} ${state.branch}`, tone: flags === '' && drift === '' ? 'clean' : 'branch' },
  ]
  if (flags !== '') pieces.push({ text: ` [${flags}]`, tone: state.dirty || (isDefault && diverged) ? 'bad' : 'warn' })
  if (!isDefault && drift !== '')
    pieces.push({ text: ` · ${state.defaultBranch} ${drift}`, tone: diverged ? 'bad' : 'warn' })
  return pieces
}
