# Coding standards

Judgement rules for review. Mechanical rules belong in a check (typecheck, `claude plugin validate`), not here.

## Guards on a union that can grow

Compare against the safe value, not the dangerous one. The check then stays correct when the union gains a value.

```ts
// Yes: refuses on 'busy', 'waiting' and any state added later.
if (state?.status !== 'idle') return refuse()
// No: lets 'waiting' through.
if (state?.status === 'busy') return refuse()
```

Example: `runAction` in `plugins/gitlab-issues/hooks/register.tsx`.

## Mocks use the engine's real types

A test mock types its fields with the engine's own type, imported from `claude-code`. Don't simplify it (`isBusy: boolean`) or copy the union by hand. The typecheck then flags every value the engine has, including new ones.

```ts
import type { SessionState } from 'claude-code'
type World = { status: SessionState['status'] }
```

## Comments

- One line, and it says why, not what.
- A known limit is marked `// shortcut: <limit>, <when to revisit>`. Example: issue paging in `plugins/gitlab-issues/hooks/register.tsx`.

## UI tests cover every surface

A UI test loops over every surface the mod supports, listed once in a `SURFACES` constant:

```ts
const SURFACES = ['terminal', 'desktop'] as const
for (const surface of SURFACES) { /* mount and assert */ }
```
