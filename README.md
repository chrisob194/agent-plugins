# agent-plugins

A Claude Code plugin marketplace.

## Plugins

### gitlab-issues

A mod that shows the open issues of the current GitLab project in a pane beside the chat, each label drawn as a chip in its GitLab color, with a one-line summary (open count, triage label counts) above the prompt.

- `/issues` opens and closes the pane. Filter chips at the top narrow the list to one label.
- The pane refreshes right after the agent runs a `glab issue …` command (or `glab api` on an issues endpoint), and marks issues created since the previous refresh as `new`.
- A card labelled `needs-triage`, `ready-for-agent` or `wayfinder:map` gets a button (`▶ Triage`, `▶ Implement`, `▶ Wayfind`) that, after a confirm in the card, runs `/clear` and then `/mattpocock-skills:triage|implement|wayfinder #N`. The button shows only when that skill is installed, and is refused while Claude is working or waiting on you. After `/clear` the skill runs as the mod's action, without the consent you gave earlier in the session.
- It also refreshes when you submit a prompt and the data is older than a minute, and on a timer (option `refreshMinutes`, default 10).
- All data comes from your existing `glab` login, run in the session's working directory: the mod reads, stores and sends no token. The project is the one `glab` finds from the git remote.

Requirements: [`glab`](https://gitlab.com/gitlab-org/cli) installed and logged in (`glab auth login`).

Your own `!glab …` commands are not seen by the mod; their changes show up at the next prompt or timed refresh.

## Install

Add the marketplace and install the plugin once, at the prompt of a terminal session:

```
/plugin marketplace add chrisob194/agent-plugins
/plugin install gitlab-issues@agent-plugins
```

Choose the **local** scope (or install at user scope and disable it by default), then enable it only in the projects where you want it, for yourself only, in the project's `.claude/settings.local.json`:

```json
{
  "enabledPlugins": {
    "gitlab-issues@agent-plugins": true
  }
}
```

`.claude/settings.local.json` is not committed, so teammates and other projects are unaffected.

To change the timed refresh interval, open `/config` and set the mod's `refreshMinutes` row.

## Developing

```
claude plugin validate plugins/gitlab-issues
claude plugin test plugins/gitlab-issues
claude --plugin-dir plugins/gitlab-issues
```
