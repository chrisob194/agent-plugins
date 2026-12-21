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

**Drift**:
How far the local default branch is ahead of, behind, or diverged from the same branch on the remote.
_Avoid_: sync state, out of date

**Alignment**:
The step before every **Action** that switches to the default branch and fast-forwards it to the remote, or refuses when it cannot.
_Avoid_: sync, checkout
