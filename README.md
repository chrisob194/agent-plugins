# agent-plugins

A Claude Code plugin marketplace.

## Plugins

### issues

A mod that shows the open issues, merge requests and latest pipelines of the current repo, on GitHub or GitLab, in a pane beside the chat, each label drawn as a chip in its tracker color, with a one-line summary (open count, triage label counts) above the prompt.

- `/issues` opens and closes the pane. Its header names the project; below it three tabs, `Issues 12 · Merge requests 3 · Pipelines ● 2` on GitLab, `Issues 12 · Pull requests 3 · Actions ● 2` on GitHub. The third counts only the pipelines running or waiting, and shows no count when none are. The selected tab stays across refreshes.
- **Issues tab**: filter chips at the top narrow the list to one label. A card whose issue has an open merge request shows `↗ !12` (`↗ #12` on GitHub), which opens it.
- **Merge requests tab** (pull requests on GitHub): filters `open` (default), `merged`, `closed` (closed without merge). Each row's `↗`, number and title open the merge request; it shows `[draft]` and `[conflicts]` when they apply, the source branch, the author, the age and the issue it closes as `#n`: from the pull request's closing issue references on GitHub, from a source branch named `<iid>-…` on GitLab. Open merge requests load with every refresh (up to 100); merged and closed load when that filter is pressed, 20 at a time, newest update first, with `Show more` for the next 20.
- **Pipelines tab** (Actions on GitHub): the latest 20 pipelines of all branches, newest first, loaded with every refresh. Each row shows its state (◐ running, ○ waiting, ✓ passed, ✗ failed, ⊘ canceled, » skipped), followed dimmed by the tracker's own word when it says more (`manual`, `timed_out`); `↗` and the id (`#123` on GitLab), which open the pipeline; the branch, which opens the open merge request from it when there is one; and the age. On GitHub a row also names the workflow and the commit title.
- When one tracker call fails and the others answer, only its tab shows the error, and its label carries `!`. A failure that leaves no project (no remote, CLI not logged in) fills the whole pane.
- The pane refreshes right after the agent runs a `gh issue …` / `gh pr …` / `gh run …` / `glab issue …` / `glab mr …` / `glab ci …` / `glab pipeline …` command, `gh api` / `glab api` on an issues, pulls, merge requests, actions runs or pipelines endpoint, or `git push`, and marks issues created since the previous refresh as `new`. Only the CLI of the tracker in use is recognized.
- A card labelled `needs-triage`, `ready-for-agent` or `wayfinder:map` gets a button (`▶ Triage`, `▶ Implement`, `▶ Wayfind`) that, after a confirm in the card, aligns the repo (below), runs `/clear`, switches the model (below) and then runs `/mattpocock-skills:triage|implement|wayfinder #N`. The button shows only when that skill is installed, and is refused while Claude is working or waiting on you. After `/clear` the skill runs as the mod's action, without the consent you gave earlier in the session.
- **Model picker**: the confirm row picks the model the Action runs on: `opus` (preselected unless the options below say otherwise), `sonnet`, `haiku`, any other model set in the options, or `session`. The mod switches with `/model`, as if you typed it: the session stays on that model, and **the pick becomes your default for new sessions**. `session` runs no `/model` and changes neither. When the switch fails, a toast says why and the skill does not run; the session is already cleared by then.
- The pane header and the summary row show where the session works, Starship-style: `on  main [!⇣3]` on the default branch, `on  feat/x [!] · main ⇣3` elsewhere, `on  main` when clean and aligned. `!` means tracked changes (untracked files do not count), `⇡n` / `⇣n` the local default branch ahead of / behind the remote's, `⇕` diverged. The `` glyph needs a Nerd Font, so other surfaces draw `⎇`. The default branch comes from the tracker; the remote is `origin`, else the first. Hidden outside a git repo or without a remote. The state is read again at every refresh and right after the agent runs `git switch`, `checkout`, `pull`, `merge`, `commit`, `push`, `stash` or `reset`, never fetching: the ahead/behind counts are as of the last fetch.
- **Toolbar** (in the pane header, under the branch): one icon per operation, with a tooltip that names it under the pointer or the keyboard focus. The icons need a Nerd Font on the terminal; other surfaces draw `↻`, `⌂`, `⇣`, and one without a pointer (mobile) shows the names instead.
  - **Refresh** (always shown) refetches the three tabs and rereads the branch state; with the merged or closed list on screen, it also reloads that list from its first page. Pressed during a refresh, it queues one more.
  - **Switch to `<default>`** (shown on another branch) runs `git switch`, without fetching or pulling. With tracked changes, with the default branch checked out in another worktree, or while Claude is working or waiting on you, nothing changes and a toast says why.
  - **Pull `<default>`** fetches, then fast-forwards the default branch only: `git merge --ff-only` when it is checked out, `git fetch <remote> <default>:<default>` otherwise. When it has diverged, or is checked out in another worktree, nothing changes and a toast says why.
  - **New issue** (shown when Matt Pocock's skills are installed) opens a confirm row under the toolbar, with the same model picker as a card's. On confirm it aligns the repo, runs `/clear`, switches the model and writes `/issues:new-issue ` in the prompt box, before any draft already there. Nothing is sent: add the idea and press Enter. It is refused like any other Action.
  - **Retro** (shown when `mattpocock-skills:retro` is installed) opens a confirm row with two ways to look back on the session. Neither aligns the repo, clears the session or switches its model, and both are refused while Claude is working or waiting on you.
    - _Retro in this session_ runs `/mattpocock-skills:retro` in the conversation, as if you typed it: the candidates come in the chat, and no issue is published.
    - _Retro in a fork on `<model>`_ runs it in the background, in a copy of the session on the model of the `retroModel` option, and publishes **one** issue with all the candidates, labelled `enhancement` and your `needs-triage` label. The session gets no message and stays usable, `/clear` included. A toast says it started; another gives the issue's link, or why there is none. After a failure, look at the pane before trying again: the fork may have published before it broke. It publishes nothing when no candidate is worth proposing, or when the repo has no `docs/agents/issue-tracker.md`. One runs at a time, for 10 minutes at most; closing Claude Code may end it.
    - The fork is a `claude -p` process on your login, billed like any other use. It can read the repo and run the tracker's `issue list`, `issue view` and `issue create`: it cannot edit files, run other commands that change anything or start agents, and what it lacks is denied, never asked. It loads none of your settings files, hooks or MCP servers, so a sign-in through `apiKeyHelper` does not reach it.
  - Switch, Pull and the start of an Action never overlap: while one runs, another is refused with a toast that names it.
- **Alignment** runs before every Action that clears the session, New issue included: `git fetch`, then a refusal on tracked changes (never a stash), then `git switch` to the default branch and `git merge --ff-only`. When the default branch has diverged, is checked out in another worktree, or the switch fails (an untracked file in the way), a toast says why and neither `/clear` nor the skill runs. The previous branch is left as it was.
- **`/issues:new-issue <idea>`** is a skill that turns an idea into one issue `/implement` can pick up without a `/triage` pass. Only you can start it, typed or through the New issue button. It explores the repo, stops when an open issue, the code or `.out-of-scope/` already answers the idea, and asks you only the decisions that change what gets built and that nothing in the repo settles; it lists the others in the issue as assumptions. It publishes without a draft to approve. When the idea is still foggy, or is more than one session's work, it publishes nothing and names the skill to type next: `/mattpocock-skills:wayfinder`, or `/mattpocock-skills:to-spec` and then `/mattpocock-skills:to-tickets`. It follows the repo's `docs/agents/` files, written by `/setup-matt-pocock-skills`, for the tracker, the labels and the language.
- It also refreshes when you submit a prompt and the data is older than a minute, and on a timer (option `refreshMinutes`, default 10).
- All data comes from your existing `gh` or `glab` login, run in the session's working directory: the mod reads, stores and sends no token. The repo is the one the CLI finds from the git remote. On GitHub, pull requests are kept out of the issues and listed in their own tab.

Requirements: [`gh`](https://cli.github.com) for GitHub or [`glab`](https://gitlab.com/gitlab-org/cli) for GitLab, installed and logged in (`gh auth login` / `glab auth login`).

Your own `!gh …` / `!glab …` commands are not seen by the mod; their changes show up at the next prompt or timed refresh.

#### Options

| Option               | Default           | What it does                                                                                                                                               |
| -------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tracker`            | `auto`            | `github`, `gitlab`, or `auto`: GitHub when the git remote's host is `github.com`, GitLab otherwise (GitLab may be self-hosted).                            |
| `needsTriageLabel`   | `needs-triage`    | Counted in the summary row; gives a card the Triage button.                                                                                                |
| `readyForAgentLabel` | `ready-for-agent` | Counted in the summary row; gives a card the Implement button.                                                                                             |
| `readyForHumanLabel` | `ready-for-human` | Counted in the summary row.                                                                                                                                |
| `wayfinderMapLabel`  | `wayfinder:map`   | Gives a card the Wayfind button.                                                                                                                           |
| `refreshMinutes`     | `10`              | The timed refresh interval.                                                                                                                                |
| `modelPicker`        | `true`            | `false` removes the model picker: the Actions that have one run on the session's model and no `/model` is run.                                             |
| `defaultModel`       | `opus`            | The model preselected in the picker: `opus`, `sonnet`, `haiku`, a full model id, or `session`.                                                             |
| `triageModel`        | unset             | Preselected for Triage instead of `defaultModel`.                                                                                                          |
| `implementModel`     | unset             | Preselected for Implement instead of `defaultModel`.                                                                                                       |
| `wayfindModel`       | unset             | Preselected for Wayfind instead of `defaultModel`.                                                                                                         |
| `newIssueModel`      | unset             | Preselected for New issue instead of `defaultModel`.                                                                                                       |
| `retroModel`         | `haiku`           | The model a retro in a fork runs on: an alias or a full model id. `modelPicker` and `defaultModel` have no effect on it; empty or `session` means `haiku`. |

`/config` saves them in your user settings (`~/.claude/settings.json`). The mod reads them from each of Claude's settings files at every refresh, so `.claude/settings.local.json` overrides `.claude/settings.json`, which overrides `~/.claude/settings.json`, and a change shows up at the next refresh without a restart. To set one for a single project, write it by hand in that project's `.claude/settings.local.json`:

```json
{
  "pluginConfigs": {
    "issues@agent-plugins": {
      "options": { "tracker": "gitlab", "readyForAgentLabel": "agent-ready" }
    }
  }
}
```

The pane does not read `docs/agents/issue-tracker.md` or `docs/agents/triage-labels.md`, only the `new-issue` skill and the forked retro do: a repo that renames its triage labels sets them here too.

## Install

Add the marketplace and install the plugin once, at the prompt of a terminal session:

```
/plugin marketplace add chrisob194/agent-plugins
/plugin install issues@agent-plugins
```

Choose the **local** scope (or install at user scope and disable it by default), then enable it only in the projects where you want it, for yourself only, in the project's `.claude/settings.local.json`:

```json
{
  "enabledPlugins": {
    "issues@agent-plugins": true
  }
}
```

`.claude/settings.local.json` is not committed, so teammates and other projects are unaffected.

## Developing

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

When you update Bun, change `packageManager` and `engines.bun` in `package.json` and the image tag in `.github/workflows/check.yml` together. The workflow fails when the image differs from `packageManager`; nothing checks `engines.bun`.

The types of the `claude-code` module are not in npm or in this repo: Claude Code writes them to `plugins/issues/.claude-plugin/types/`, which git ignores, when an interactive session loads the plugin from its folder. Without them the typecheck reports hundreds of false errors, `Cannot find module 'claude-code'` among them. To generate them, or to update them after a Claude Code update, run `claude --plugin-dir plugins/issues` in the main checkout and exit once the prompt appears. `claude -p`, `claude plugin validate` and `claude plugin test` do not write them.

A worktree created by Claude Code gets a copy of the types from the main checkout, through `.worktreeinclude`. In one created with `git worktree add`, or before the types were generated in the main checkout, copy the folder there by hand.
