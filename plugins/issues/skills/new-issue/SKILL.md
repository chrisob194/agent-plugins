---
name: new-issue
description: Turn an idea into one agent-ready issue, or learn which skill the idea needs instead.
argument-hint: '<idea>'
disable-model-invocation: true
---

# New issue

The idea: $ARGUMENTS

Turn it into one issue that `/implement` can work from without a `/triage` pass, or hand it over to the skill that fits it. You decide the route from evidence, publish without asking for approval, then report. The only writes are the issue itself and what the domain-modeling skill records while grilling: the idea is built later, from the issue.

## 1. Preconditions

- No idea above: ask for it, and wait.
- The issue tracker is configured in the repo's agent docs (an `## Agent skills` section in `AGENTS.md` or `CLAUDE.md`, usually pointing at `docs/agents/issue-tracker.md`). When it is not, tell the user to run `/setup-matt-pocock-skills` and stop.

## 2. Explore

Read the tracker doc, the triage labels doc, the glossary and the ADRs in the area. The tracker doc rules every tracker operation below: its CLI, its conventions, its language for issues. Then explore the code the idea touches.

Search by domain concept, not only by the idea's wording, for:

- an **open issue** that already covers the idea;
- an **existing implementation** of it;
- a **prior rejection** in `.out-of-scope/`.

On a match, report it with its link or location and where you looked, publish nothing, and stop. An issue, feature or rejection that only overlaps is no match: carry on, and name it in the brief.

For a bug, try to reproduce it, with commands that leave the repo and any shared system as they were. Note the steps and the outcome.

Done when each of the three searches has an answer, and a bug has a reproduction attempt.

## 3. List the open decisions

Breadth-first: walk the whole idea and list every decision it leaves open before settling any. Sort each into one of three:

- **Fog**: you cannot phrase the question precisely yet, because it hangs on something nobody has worked out.
- **The user's**: different answers would lead to building different things, **and** neither the code, the glossary, the ADRs nor the user's request points to one.
- **Yours**: every other one. Settle it now, and record the choice and its reason as an **assumption**.

With fog on the list, go to step 4: grilling waits for the skill you hand over to.

With decisions of the user's, call the Skill tool twice, for "grilling" and "domain-modeling", and grill on those alone. End your turn on the questions: the route comes after the answers, since they can change the slices. A question the user leaves unanswered, or tells you to skip, stays an **open question**: move on without it. Answers can open new decisions: sort those too. Once each of them is answered or skipped the grilling is over: go on to step 4 without asking for a confirmation.

Done when the list has fog, or when every decision is settled or an open question.

## 4. Derive the route

List the **vertical slices** of the work: each a narrow but complete path through every layer, verifiable on its own. A session holds the slices that fit in one fresh context window, tests and review included. The list is done when the slices together cover the whole idea. Read the route off the two lists, whatever the idea's apparent difficulty:

| What the lists show                        | Route                                                                                                         |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Fog                                        | Publish nothing. The command to type is `/mattpocock-skills:wayfinder <the idea>`.                            |
| No fog, more slices than one session holds | Publish nothing. The commands to type are `/mattpocock-skills:to-spec`, then `/mattpocock-skills:to-tickets`. |
| No fog, one session's work                 | Publish one issue: step 5.                                                                                    |

Only the user can start those skills. On a handover, end with the command, to type **in this session** so it keeps this context, and the reason: the fog, or the slices, listed. Add the assumptions and the open questions, so the next skill starts from them. Then stop.

## 5. Publish the issue

The body is the agent brief, the contract an agent works from days or weeks later. Name behaviors, types, signatures and config shapes, which outlive a refactor; file paths and line numbers go stale, so they stay out. Use the glossary's terms.

```markdown
## Agent Brief

**Category:** bug / enhancement
**Summary:** one line on what needs to happen

**Current behavior:**
What happens now. For a bug, the broken behavior, with the steps that reproduce it.

**Desired behavior:**
What happens once the work is done, edge cases and errors included.

**Key interfaces:**

- `TypeName` or `functionName()`: what changes, and why

**Acceptance criteria:**

- [ ] A specific criterion, testable on its own

**Out of scope:**

- An adjacent thing this issue leaves alone

**Assumptions:**

- A choice the agent made, and why

**Open questions:**

- A question left unanswered, and what hangs on it

**Route:**
Why this is one session's work: its slices, and that no decision is fog.
```

Leave out **Assumptions** and **Open questions** when they are empty.

Give it exactly one category label, `bug` or `enhancement`, and one state label, the first that fits:

1. `needs-triage`: a question is open, or a bug could not be reproduced. Say which under **Open questions**.
2. `ready-for-human`: an agent cannot do the work (a judgment call, external access, manual testing). Say why under **Route**.
3. `ready-for-agent`: fully specified.

These are role names: apply the strings the triage labels doc maps them to, or the names themselves when it has no mapping.

Done when the issue, read back from the tracker, has the whole body and both labels.

## 6. Report

The issue's link, its state label, the route and the reason for it, the assumptions, and the open questions when there are any. When the grilling edited the glossary or an ADR, on any route, name the files: they are uncommitted, and the issue may use their terms.
