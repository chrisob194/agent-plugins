# agent-plugins

A Claude Code plugin marketplace.

## Plugins

### issues

A mod that shows the open issues of the current repo, on GitHub or GitLab, in a pane beside the chat, each label drawn as a chip in its tracker color, with a one-line summary (open count, triage label counts) above the prompt.

- `/issues` opens and closes the pane. Filter chips at the top narrow the list to one label.
- The pane refreshes right after the agent runs a `gh issue …` / `glab issue …` command (or `gh api` / `glab api` on an issues endpoint), and marks issues created since the previous refresh as `new`. Only the CLI of the tracker in use is recognized.
- A card labelled `needs-triage`, `ready-for-agent` or `wayfinder:map` gets a button (`▶ Triage`, `▶ Implement`, `▶ Wayfind`) that, after a confirm in the card, runs `/clear` and then `/mattpocock-skills:triage|implement|wayfinder #N`. The button shows only when that skill is installed, and is refused while Claude is working or waiting on you. After `/clear` the skill runs as the mod's action, without the consent you gave earlier in the session.
- It also refreshes when you submit a prompt and the data is older than a minute, and on a timer (option `refreshMinutes`, default 10).
- All data comes from your existing `gh` or `glab` login, run in the session's working directory: the mod reads, stores and sends no token. The repo is the one the CLI finds from the git remote. On GitHub, pull requests are not listed.

Requirements: [`gh`](https://cli.github.com) for GitHub or [`glab`](https://gitlab.com/gitlab-org/cli) for GitLab, installed and logged in (`gh auth login` / `glab auth login`).

Your own `!gh …` / `!glab …` commands are not seen by the mod; their changes show up at the next prompt or timed refresh.

#### Options

| Option | Default | What it does |
| --- | --- | --- |
| `tracker` | `auto` | `github`, `gitlab`, or `auto`: GitHub when the git remote's host is `github.com`, GitLab otherwise (GitLab may be self-hosted). |
| `needsTriageLabel` | `needs-triage` | Counted in the summary row; gives a card the Triage button. |
| `readyForAgentLabel` | `ready-for-agent` | Counted in the summary row; gives a card the Implement button. |
| `readyForHumanLabel` | `ready-for-human` | Counted in the summary row. |
| `wayfinderMapLabel` | `wayfinder:map` | Gives a card the Wayfind button. |
| `refreshMinutes` | `10` | The timed refresh interval. |

`/config` saves them in your user settings (`~/.claude/settings.json`). The mod reads them from Claude's merged settings at every refresh, so `.claude/settings.local.json` overrides `.claude/settings.json`, which overrides `~/.claude/settings.json`, and a change shows up at the next refresh without a restart. To set one for a single project, write it by hand in that project's `.claude/settings.local.json`:

```json
{
  "pluginConfigs": {
    "issues@agent-plugins": {
      "options": { "tracker": "gitlab", "readyForAgentLabel": "agent-ready" }
    }
  }
}
```

The mod does not read `docs/agents/issue-tracker.md` or `docs/agents/triage-labels.md`: a repo that renames its triage labels sets them here too.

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
claude plugin validate plugins/issues
claude plugin test plugins/issues
claude --plugin-dir plugins/issues
```
