import type { Run } from './drivers'

export const SKILLS = 'mattpocock-skills'
export const RETRO_COMMAND = `${SKILLS}:retro`
// The longest the engine lets a process run.
export const FORK_MS = 600_000

// The skill's own text ends by presenting the candidates to a person; a fork has none, so this replaces that step.
const promptOf = (
  cli: string,
) => `/${RETRO_COMMAND} The session to look back on is this conversation, up to this message. You are a copy of it, running unattended: nobody will read or answer you. Do steps 1 to 3 of the skill, then, in place of step 4, publish the candidates as one issue:

1. Read the repo's issue tracker doc and triage labels doc (usually docs/agents/issue-tracker.md and docs/agents/triage-labels.md). They rule the issue's language and the label strings. With no tracker doc, publish nothing.
2. List the open issues, and view those that may already cover a candidate. Refer to an issue that covers one by its number, instead of repeating the candidate.
3. With no candidate worth proposing, publish nothing.
4. Otherwise create ONE issue holding all the candidates, most severe first. Each has its category, the moment of the session it comes from, and the proposed fix. Labels: \`enhancement\`, and the repo's string for the \`needs-triage\` role.

You can read the repo and run three commands: ${cli} issue list, ${cli} issue view and ${cli} issue create. Run each on its own, with no pipe, redirection or variable, and with the flags that keep it from asking (such as --yes for glab). Pass the issue's body as "$(cat <<'EOF' … EOF)": any other form of a body with Markdown headings is denied. Everything else is denied too: do not look for a way around it.

End with exactly one line, and nothing after it. When you created the issue:
ISSUE: <the URL the command printed>
When you did not:
NO ISSUE: <the reason, in one short sentence>`

// A copy of the session that can only read the repo and use the tracker's issue commands.
// shortcut: --restricted also leaves out a sign-in kept in the settings files (apiKeyHelper), pass it with --settings when someone needs it
export const forkArgv = (fork: { sessionId: string; model: string; cli: string; skillsDir: string }) => [
  ...['claude', '-p', promptOf(fork.cli)],
  ...['--resume', fork.sessionId, '--fork-session', '--no-session-persistence'],
  ...['--model', fork.model],
  // no settings files, so none of the person's allow rules, hooks or MCP servers; the skills then need their folder named
  ...['--restricted', '--strict-mcp-config', '--plugin-dir', fork.skillsDir],
  ...['--permission-mode', 'dontAsk', '--permission-prompts', 'none', '--output-format', 'json'],
  ...['--tools', 'Bash,Read,Grep,Glob,Skill'],
  ...[
    '--allowedTools',
    ...['list', 'view', 'create'].map(verb => `Bash(${fork.cli} issue ${verb} *)`),
    `Skill(${SKILLS}:*)`,
  ],
]

// The transcript's file name, without its extension, is the session's id; undefined when the session keeps none.
export const sessionIdOf = (transcriptPath: string) => /([^/\\]+)\.jsonl$/.exec(transcriptPath)?.[1]

type InstalledPlugin = { id: string; scope: string; enabled: boolean; projectPath?: string; installPath: string }

// Where the copy of Matt Pocock's skills this folder uses is installed, whatever its marketplace.
export const findSkillsDir = async (run: Run, cwd: string): Promise<string> => {
  const ran = await run(['claude', 'plugin', 'list', '--json'])
  const copies = (JSON.parse(ran.stdout) as InstalledPlugin[]).filter(
    one => one.enabled && one.id.startsWith(`${SKILLS}@`),
  )
  // the list holds every project's copy, each perhaps at its own version
  const [nearest] = copies
    .filter(({ projectPath: path }) => path !== undefined && (cwd === path || cwd.startsWith(`${path}/`)))
    .sort((a, b) => b.projectPath!.length - a.projectPath!.length)
  const found = nearest ?? copies.find(one => one.scope === 'user') ?? copies[0]
  if (!found) throw new Error("the folder of Matt Pocock's skills was not found.")
  return found.installPath
}

export type ForkEnd = { issue: string } | { reason: string }

// Reads how the fork ended from its --output-format json; throws what went wrong.
export const readForkEnd = (ran: Awaited<ReturnType<Run>>): ForkEnd => {
  let answer: { is_error?: boolean; result?: unknown } = {}
  try {
    answer = JSON.parse(ran.stdout)
  } catch {
    // it broke before answering: stderr says why
  }
  const said = typeof answer.result === 'string' ? answer.result.trim() : ''
  if (ran.exitCode !== 0 || answer.is_error)
    throw new Error((said || ran.stderr.trim() || `exit code ${ran.exitCode}`).slice(0, 300))
  // a small model may dress the line in Markdown
  const [, verdict, rest = ''] = [...said.matchAll(/^[\s*_`]*(NO ISSUE|ISSUE):[\s*_`]*(.+)$/gm)].at(-1) ?? []
  const issue = /https?:\/\/\S+\/(?:issues|work_items)\/\d+/.exec(rest)?.[0]
  if (verdict === 'ISSUE' && issue !== undefined) return { issue }
  if (verdict === 'NO ISSUE') return { reason: rest.trim() }
  throw new Error('it ended with neither an issue link nor a reason.')
}
