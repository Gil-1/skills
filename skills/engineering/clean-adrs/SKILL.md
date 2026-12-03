---
name: clean-adrs
description: Checks every ADR in a scope against the code and the other ADRs, then deletes, merges or rewrites each so only true, needed decisions remain. Use when the user asks to clean up, dedupe or consolidate ADRs.
disable-model-invocation: true
---

# Clean ADRs

Scope: the ADRs the user names, or the whole ADR folder if they name none.

The code shows what the system does. An ADR explains why. Keep an ADR only for a decision that is costly to reverse, surprising without context, and based on a real trade-off.

Read the repo's ADR rules, then review every ADR in scope alongside the code it describes.

Categorise each ADR, or each point in it, as:

- Duplicate: a statement another ADR also makes, even one about an unrelated topic
- Stale: the code no longer does what it says
- Obvious: the code, its tests or a README already make it plain, and no why is left
- Needed: a current decision that meets all three criteria above, with its rationale

For each, take this action:

- Duplicate: keep it only in the ADR whose topic it is, delete it everywhere else and cite that ADR if needed; merge two ADRs on one decision into one
- Stale — if the code violates a decision that still stands, file an issue for the code. If only the wording is stale, correct it. If the decision changed, delete the obsolete ADR and let Git preserve its history. Give the current decision a new ADR number if it meets the criteria and has no ADR of its own.
- Obvious: delete it
- Needed: keep it

Delete ADRs that fail the criteria. Name the reason for every removal and update every link to a deleted ADR. When merging ADRs for the same decision, keep the owner's number.

Estimate how many ADRs and lines we shed.
