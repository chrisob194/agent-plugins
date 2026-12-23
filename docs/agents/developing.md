# Developing

```
bun install
bun fmt
bun lint --max-warnings 0
bun run typecheck
bun run test
claude plugin validate plugins/issues
claude --plugin-dir plugins/issues
```

`bun run typecheck` checks the issues plugin with `bun check`, the type checker built into Bun: use the Bun version pinned in `package.json`. `bun run test` runs `claude plugin test` on it (`bun test`, without `run`, is Bun's own test runner).

`bun fmt` formats the repo, Markdown included, and `bun lint` lints it. Both are built into Bun and configured in `bunfig.toml`. Don't add package scripts named `fmt`, `lint` or `check`: Bun would run them instead of its own tools.

`bun install` has no package to install: it activates the pre-commit hook in `.githooks/`, for the clone and all its worktrees. The hook formats the staged files, stages them again and lints them; a lint error or warning blocks the commit. So does a file with both staged and unstaged changes: stage the rest or put it away first. `git commit --no-verify` skips the hook.

On every pull request and push to `main`, a GitHub Actions workflow runs in the `oven/bun` image: it checks the format, lints, validates the issues plugin and runs its tests. It does not typecheck, because the types below are not in the repo: run `bun run typecheck` locally. For the same reason `bun lint` finds more locally, such as an engine call that is not awaited.

When you update Bun, change `packageManager` in `package.json` and the image tag in `.github/workflows/check.yml` together. The workflow fails when they differ.

The types of the `claude-code` module are not in npm or in this repo: Claude Code writes them to `plugins/issues/.claude-plugin/types/`, which git ignores, when an interactive session loads the plugin from its folder. Without them the typecheck reports hundreds of false errors, `Cannot find module 'claude-code'` among them. To generate them, or to update them after a Claude Code update, run `claude --plugin-dir plugins/issues` in the main checkout and exit once the prompt appears. `claude -p`, `claude plugin validate` and `claude plugin test` do not write them.

A worktree created by Claude Code gets a copy of the types from the main checkout, through `.worktreeinclude`. In one created with `git worktree add`, or before the types were generated in the main checkout, copy the folder there by hand.
