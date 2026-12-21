---
name: patch-retro
description: "Retro over recent git history: finds code that keeps getting patched, traces each repeat to its cause, and proposes architectural fixes as before/after diagrams for the user to pick from. Use when the user asks for a patch retro, asks why the same areas keep breaking, or wants to prevent a recurring class of fixes."
disable-model-invocation: true
---

# Patch Retro

Read recent history for **repeat patches**: places where work had to come back to fix, re-fix, or finish the same kind of mistake. Trace each repeat to its cause, prove it against the code as it is today, and show the user architectural fixes they can pick from. This skill proposes; the target repo stays unchanged apart from the report file.

## 1. Set the window

Use the window the user gave (`since <ref>`, dates, last N PRs) exactly as given: dates are inclusive, in the repo's local time, by commit date. Default: today and the 6 days before. With the default only, if there are fewer than 30 non-merge commits, widen to 28 days and say so. If the window ends before HEAD, step 5 checks the later commits for fixes that already resolved a class.

## 2. Find candidate classes

Raw churn is a map of where to look; evidence is a commit that fixes, re-fixes, or finishes earlier work: the same function changed again, a change undone or reworked hours later, a later PR fixing an earlier one. Start from the bundled script, run inside the repo:

```bash
node <this skill>/scripts/history.mjs <start> <end>
```

Add `--commits` for every commit with its PR. The **ranked files** are those in its Files table with 3+ fix PRs (the top 10 if fewer); each is named by exact path in a proposal or list line ("Uninspected" counts), and the report's `ranked` field lists them so the renderer can check. Before calling fixes noise, regroup them across PRs by the exact operation they added (a wait, a trim, a route): two PRs adding the same operation are one cluster.

Group by concept, not path; test-harness code is code. Rank first clusters whose fixes span **2+ merged PRs**, or repeat one fix across several older sites (the script's "same line added at 2+ older sites" section, even when it is a PR's first commit); finish those before other fix-up chains inside one PR, which are usually feature iteration. Read diffs in rank order, about 40 in all plus the PR and issue bodies the evidence needs, until each cluster has a verdict. A verdict needs at least one of its diffs read; a cluster judged from messages or stats alone goes under "Uninspected". Each cluster appears in exactly one list.

## 3. Name the cause and the verdict

A **problem class** is one kind of mistake that keeps happening, named by its cause through a lens: **two owners** (state, a rule, or a derived value written in several places that drift), **shotgun change**, **implicit order**, **wrong lifetime** (state held by an owner shorter or longer than its job), **leaky boundary**, or **timing** (find the owner that should serialize the work).

One commit can belong to more than one class. Each class gets one verdict:

- **Structural**: the code's shape makes the mistake easy or forces scattered edits. Goes to step 4.
- **Check candidate**: the mistake has a fixed pattern a lint rule, type, or test guard could catch, with no shape change needed, and nothing at HEAD enforces it yet (read the lint config, hooks, CI workflows, and check tests). One line each (pattern, 2+ hashes whose diffs remove that pattern, quoting the removed expression) as a hand-off for a checks skill. A check that exists but fires late or is unwired is itself the candidate.
- **Resolved in window** (or **after window**, found in step 5): 2+ evidence commits of the same cause **before** a later commit gave the class one owner or a check that guards the callers (a test of the helper alone doesn't). Listed with that commit, as confirmation the class was real; `PROOF.md` re-scores what a partial fix left.
- **Noise**: feature iteration, a one-off, an external change, a cleanup whose commit, PR body, and tests name no failure, or repeat fixes in code deleted later in the window. One line with hashes.

## 4. Draft proposals

For each structural class, draft one architectural change that removes the class: what moves, merges, or gets a single owner. Prefer deleting or merging code over adding a layer. The owner does the write or read itself, not through a callback callers can skip. Give a cost on the S/M/L scale in `PROOF.md` and the HEAD file:line of each place the draft touches.

## 5. Prove each proposal

Proof is a separate, adversarial pass that tries to refute each draft, following [`PROOF.md`](PROOF.md). If you can start a subagent, start **one** and hand it `PROOF.md`, the repo path, the window, per draft the class, lens, change, HEAD locations, the boxes and arrows it will draw, and cited hashes, and the check-candidate, resolved, and noise lists. If none can be started, run `PROOF.md` yourself and say so in the report. Discovery's reading budget doesn't apply here: the proof reads every diff cited by a draft, a check candidate, or a resolved item.

## 6. Draw the report

Write the report as JSON and render it with the bundled script, which draws the panels as Mermaid flowcharts, computes the counts, and checks the keep rule and panel rules:

```bash
node <this skill>/scripts/retro-report.mjs .scratch/patch-retro-<window-end>.json .scratch/patch-retro-<window-end>.html
```

```json
{"title": "...", "subtitle": "window, commit and merged-PR counts from history.mjs, legend",
 "proposals": [{"title": "...", "change": "one sentence", "cost": "S", "risk": "main risk",
   "singlePR": false, "episodes": [{"defect": "missed trim on cancel", "hashes": ["abc1234"], "mark": "prevented", "reason": "..."}],
   "before": {"boxes": [{"id": "a", "label": "claim", "sub": "optional line", "state": "red", "badge": 2}],
              "edges": [["a", "b"]]},
   "after": {"boxes": [...], "edges": [...]}}],
 "ranked": ["src/jobs/repository.py"],
 "lists": {"Below threshold": ["..."], "Check candidates": ["..."], "Resolved in window": ["..."], "Resolved after window": ["..."], "Noise": ["..."], "Uninspected": ["..."]}}
```

`proposals` holds kept proposals only; the rest go in the lists. Fix every warning it prints. Rules for the panels:

- Boxes in both panels keep the same ids and order, so Mermaid lays them out alike. An edge may carry a short label as a third item, `["a", "b", "write order"]`, naming the work it does; label calls whose count matters (`once per batch`).
- **Before** draws the repeating structure still at HEAD: every duplicate writer, bypass, or split owner in its own box, with the duplicated work named in each sub-label, so the reader sees why the patches happened. Red marks the boxes whose structure caused the prevented episodes. Badges, if used, add up to the prevented count; leave them off when one episode spans several red boxes.
- **After** keeps Before's boxes and adds the new owner in green where it replaces a box, or between the callers and the store it now guards; the store stays, written only by the owner. Draw only the arrows of the mechanism, not every unrelated read or write of the same store. Logic that moves inside the owner is named in its sub-label, so nothing looks deleted that wasn't. Opt-outs and exceptions get their own box and arrow. A box the proposal deletes leaves the panel, and each of its callers gets an arrow to the box that replaces it.
- Arrows point in call or run order: whatever runs first (a fixture, a hook, a caller) points at what it sets up or calls.

Open the page with lavish (`npx -y lavish-axi <html>`), where the user can annotate it and tick the proposals to take; otherwise give the user its path. Say so if git shows `.scratch/` as untracked.

## 7. Hand the decision to the user

End with a numbered list: proposal, cost, prevented and amplified counts. If nothing was kept, say "no structural fix earned its place this window" and list the below-threshold items for the user to overrule. Ask which to take (in lavish, `npx -y lavish-axi poll <html>` returns the ticked proposals), then stop.
