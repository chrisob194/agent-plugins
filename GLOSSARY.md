# agent-plugins

Claude Code mods that surface a repo's work (issues, triage state) beside the chat and start Matt Pocock's skills on it.

## Language

**Tracker**:
The place where a repo's issues live: GitHub or GitLab.
_Avoid_: forge, provider, backend

**Driver**:
The part of the issues pane that speaks to one **Tracker** through its CLI (`gh` or `glab`): it fetches the issues and labels, recognizes the agent's issue commands and words the errors.
_Avoid_: adapter, client

**Action**:
A button on the issues pane that clears the session and starts one of Matt Pocock's skills.
_Avoid_: command, shortcut
