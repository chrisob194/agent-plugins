# The issues pane is configured in Claude's settings, not in `docs/agents/`

The issues pane needs two things Matt Pocock's skills also need: which tracker a repo uses (GitHub or GitLab) and the label strings of the triage roles. The skills keep them in `docs/agents/issue-tracker.md` and `docs/agents/triage-labels.md`, but those files are prose written for an agent, and parsing them (a heading regex, a markdown table) is fragile. A folder of our own inside each repo would make the mod invasive. So the mod reads its own plugin options from Claude's settings files, where `.claude/settings.local.json` overrides `.claude/settings.json`, which overrides `~/.claude/settings.json`. The tracker option defaults to `auto` (a `github.com` remote means GitHub, anything else GitLab), and the label options default to the canonical role names.

## Consequences

The mod merges the settings files itself, in that order, with `--settings` and the managed settings on top: Claude Code's own merge leaves out the plugin options of `.claude/settings.json` and `.claude/settings.local.json` (seen in 2.1.355), while a read of each file has them.

A repo that renames its triage labels writes them twice: in `docs/agents/triage-labels.md` for the skills, and in the plugin's options for the pane. With canonical labels, which is almost every repo, neither file needs touching.
