# agent-plugins

Claude Code mods that surface a repo's work (issues, triage state) beside the chat and start skills on it: Matt Pocock's, and one of their own.

## Language

**Tracker**:
The place where a repo's issues live: GitHub or GitLab.
_Avoid_: forge, provider, backend

**Driver**:
The part of the issues pane that speaks to one **Tracker** through its CLI (`gh` or `glab`): it fetches the issues, labels, **Merge requests** and **Pipelines**, recognizes the agent's issue, merge request and CI commands, maps the **Tracker**'s pipeline states onto the pane's six (running, waiting, passed, failed, canceled, skipped), carries out a **Merge** and words the errors.
_Avoid_: adapter, client

**Merge request**:
A proposal on the **Tracker** to merge one branch into another. The pane shows it in its **Tracker**'s own word: merge request on GitLab, pull request on GitHub.
_Avoid_: change request

**Pipeline**:
One run of the **Tracker**'s CI on a commit, with a state such as running, passed or failed. The pane shows it in its **Tracker**'s own word: pipeline on GitLab, action run on GitHub.
_Avoid_: workflow run, build, job (a pipeline's step)

**Action**:
What the issues pane does after a confirm to put a skill to work. All but Retro take the same steps: **Alignment**, clear the session, switch the model, start the skill. Triage, Implement and Wayfind sit on an issue's card and run one of Matt Pocock's skills on it. New issue belongs to no issue: a **Toolbar button** opens its confirm, and it leaves this plugin's own skill in the prompt box, for the user to complete and send. Retro belongs to no issue either and looks back on the session, so it takes none of those steps: it runs Matt Pocock's retro in the session as it is, or in a **Forked retro**.
_Avoid_: command, shortcut

**Merge**:
What the pane does, after a confirm, to an open **Merge request** its **Tracker** says can be merged: it asks the **Tracker** to merge it. It starts no skill and leaves the session and the local clone as they are, so it is not an **Action**.
_Avoid_: accept, land

**Forked retro**:
A Retro run in the background by a copy of the session, on a model of its own, which publishes its candidates as one issue. The session it copies gets no message from it.
_Avoid_: background agent, subagent

**Toolbar button**:
An icon in the issues pane's header, belonging to no issue. It runs one operation on the whole pane or the local clone and leaves the session as it is (refresh, switch, pull), or opens the confirm of an **Action** that belongs to no issue (New issue, Retro).
_Avoid_: action, tool, command

**Drift**:
How far the local default branch is ahead of, behind, or diverged from the same branch on the remote.
_Avoid_: sync state, out of date

**Alignment**:
The step before every **Action** that clears the session: it switches to the default branch and fast-forwards it to the remote, or refuses when it cannot. Retro has none.
_Avoid_: sync, checkout
