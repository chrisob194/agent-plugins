import { spawnSync } from 'node:child_process'
import { cpSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const PLUGIN = 'plugins/issues'
const TYPES = `${PLUGIN}/.claude-plugin/types`
const ENTRY = `${TYPES}/claude-code/index.d.ts`

const root = join(import.meta.dir, '..')

/** The first worktree git lists is always the main checkout. */
function mainCheckout(): string {
  const { stdout } = spawnSync('git', ['worktree', 'list', '--porcelain'], { cwd: root, encoding: 'utf8' })
  return stdout?.match(/^worktree (.+)$/m)?.[1] ?? root
}

if (!existsSync(join(root, ENTRY))) {
  const main = mainCheckout()
  if (!existsSync(join(main, ENTRY))) {
    console.error(`Missing ${ENTRY}: the types of the 'claude-code' module.
Claude Code writes them, git ignores them. To generate them, start an interactive session in the main checkout, then exit it:
  cd ${main} && claude --plugin-dir ${PLUGIN}
\`claude -p\`, \`claude plugin validate\` and \`claude plugin test\` do not write them.`)
    process.exit(1)
  }
  // shortcut: a copy already there is never refreshed, revisit if stale types cause false errors after a Claude Code update.
  cpSync(join(main, TYPES), join(root, TYPES), { recursive: true })
}

process.exit(spawnSync(process.execPath, ['check', '-p', PLUGIN], { cwd: root, stdio: 'inherit' }).status ?? 1)
