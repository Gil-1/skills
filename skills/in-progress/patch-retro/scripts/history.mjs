#!/usr/bin/env node
// Discovery views for patch-retro: commits per merged PR, files ranked by distinct PRs, failure words.
// Usage (inside the repo): node history.mjs <start-date> <end-date> [--commits]   |   node history.mjs --self-test
// --commits appends every commit as `hash PR subject`.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const WORDS = ["race", "stale", "wait", "flaky", "flake", "retry", "lock", "timeout", "guard", "missing", "leak", "overwrite", "order", "deadlock", "crash", "lost", "unreadable", "cancel", "again", "still"];

export function history(start, end, cwd = ".") {
  const git = (...a) => execFileSync("git", a, { cwd, encoding: "utf8", maxBuffer: 1 << 28 });
  const S = `--since=${start} 00:00`, E = `--until=${end} 23:59:59`;
  // commit -> PR, from first-parent merges in the window
  const pr = new Map(), prs = [];
  for (const line of git("log", S, E, "--merges", "--first-parent", "--format=%H %s").split("\n").filter(Boolean)) {
    const [m, ...rest] = line.split(" "), subj = rest.join(" "), id = (subj.match(/#\d+/) ?? [m.slice(0, 7)])[0];
    const commits = git("log", "--no-merges", "--format=%h %s", `${m}^1..${m}^2`).split("\n").filter(Boolean);
    commits.forEach((c) => pr.set(c.split(" ")[0], id));
    prs.push({ id, subj, commits: commits.reverse(), full: new Set(git("rev-list", "--no-merges", `${m}^1..${m}^2`).split("\n").filter(Boolean)) });
  }
  // renames from the window start to HEAD, so old paths count under their current home
  const moved = new Map();
  const renames = git("log", S, "--name-status", "-M", "--diff-filter=R", "--format=", "HEAD").split("\n").filter(Boolean).reverse();
  for (const r of renames) { const [, from, to] = r.split("\t"); moved.set(from, to); }
  const home = (p) => { for (let i = 0; moved.has(p) && i < 50; i++) p = moved.get(p); return p; };
  const alive = new Set(git("ls-tree", "-r", "--name-only", "HEAD").split("\n"));

  // a commit outside merged PRs counts as its own change; pure renames are not edits
  const commits = git("log", S, E, "--no-merges", "--name-only", "--diff-filter=ACMD", "--format=@@%h\x1f%s\x1f%b\x1e").split("@@").filter(Boolean).map((block) => {
    const [head, files = ""] = block.split("\x1e");
    const [h, s, b] = head.split("\x1f");
    return { h, s, text: `${s} ${b}`.toLowerCase(), pr: pr.get(h) ?? h, files: files.split("\n").filter(Boolean).map(home) };
  });
  const words = WORDS.map((w) => { const hit = commits.filter((c) => new RegExp(`\\b${w}`).test(c.text)); return { w, hit }; })
    .filter(({ hit }) => hit.length >= 2 && hit.length <= Math.max(2, commits.length / 5));
  const flagged = new Set(words.flatMap(({ hit }) => hit.map((c) => c.h)));
  const files = new Map(), dead = new Set();
  for (const c of commits) for (const f of c.files) {
    if (!alive.has(f)) { dead.add(f); continue; }
    if (!files.has(f)) files.set(f, { commits: [], prs: new Set(), fixPrs: new Set() });
    const e = files.get(f); e.commits.push(c.h); e.prs.add(c.pr);
    if (flagged.has(c.h)) e.fixPrs.add(c.pr);
  }
  // hunks of a commit whose old side blames to code from before its PR (or before the commit, outside PRs)
  const hunks = (h, full = new Set()) => {
    const out = []; let file, cur;
    for (const l of git("diff", "-U0", "--no-color", `${h}^`, h).split("\n")) {
      if (l.startsWith("--- ")) { file = l === "--- /dev/null" ? null : l.slice(6); cur = null; continue; }
      const m = file && l.match(/^@@ -(\d+)(?:,(\d+))?/);
      if (m) { cur = { file, added: [], pre: +m[1] > 0 && !full.has(git("blame", "--porcelain", "-L", `${m[1]},${m[1]}`, `${h}^`, "--", file).slice(0, 40)) }; out.push(cur); }
      else if (cur && l.startsWith("+") && !l.startsWith("+++")) cur.added.push(l.slice(1).trim());
    }
    return out;
  };
  const preSites = (h, full) => hunks(h, full).filter((x) => x.pre).length;
  // the same added line in 2+ older hunks of one commit: a fix repeated across existing copies
  const shotgun = [];
  for (const c of commits.filter((c) => flagged.has(c.h))) {
    const full = prs.find((p) => p.id === c.pr)?.full, seen = new Map();
    hunks(c.h, full).forEach((x, i) => x.pre && new Set(x.added.filter((a) => a.length >= 12 && !/^(import|from)\b/.test(a))).forEach((a) => seen.set(a, (seen.get(a) ?? 0) + 1)));
    const rep = [...seen].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 2);
    if (rep.length) shotgun.push({ c, rep });
  }
  return { commits, prs, files, dead, words, preSites, shotgun };
}

function print({ commits, prs, files, dead, words, preSites, shotgun }, start, end, all) {
  const out = [`window ${start}..${end}: ${commits.length} non-merge commits with content changes, ${prs.length} merged PRs, ${dead.size} touched files deleted by HEAD (skipped)`];
  out.push("", "== Files by PRs whose commits use a failure word (alive at HEAD, renames followed): fix PRs / all PRs  file  fix PRs");
  const house = [...files].filter(([, v]) => v.prs.size > prs.length / 3).map(([f]) => f);
  if (house.length) out.push(`(touched by over a third of PRs, left out: ${house.join(" ")})`);
  [...files].filter(([f, v]) => v.fixPrs.size >= 2 && !house.includes(f) && !/\.(md|txt|rst)$/i.test(f)).sort((a, b) => b[1].fixPrs.size - a[1].fixPrs.size || b[1].prs.size - a[1].prs.size).slice(0, 30)
    .forEach(([f, v]) => out.push(`${String(v.fixPrs.size).padStart(3)} / ${String(v.prs.size).padStart(3)}  ${f}  ${[...v.fixPrs].join(" ")}`));
  out.push("", "== Failure words (2+ hits, words in over a fifth of commits dropped)");
  words.forEach(({ w, hit }) => out.push(`${w.padEnd(11)} ${hit.length} commits, ${new Set(hit.map((c) => c.pr)).size} PRs: ${hit.map((c) => `${c.h}(${c.pr})`).join(" ")}`));
  out.push("", "== Same line added at 2+ older sites in one commit (a fix repeated across existing copies, even as a PR's first commit)");
  shotgun.forEach(({ c, rep }) => out.push(`${c.h}(${c.pr}) ${c.s}`, ...rep.map(([a, n]) => `  x${n}  ${a.slice(0, 90)}`)));
  out.push("", "== Follow-up commits that use a failure word, by merged PR (after the PR's first commit); [N pre-PR hunks] = edits code older than the PR, so 2+ is a repeated fix, not iteration");
  const flagged = new Set(words.flatMap(({ hit }) => hit.map((c) => c.h)));
  for (const p of prs) {
    const later = p.commits.slice(1).filter((c) => flagged.has(c.split(" ")[0]));
    if (later.length) out.push(`${p.id} ${p.subj}`, ...later.map((c) => { const n = preSites(c.split(" ")[0], p.full); return `  ${c}${n ? ` [${n} pre-PR hunks]` : ""}`; }));
  }
  if (all) out.push("", "== Commits: hash PR subject", ...commits.map((c) => `${c.h} ${c.pr} ${c.s}`));
  return out.join("\n");
}

function selfTest() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "history-test-"));
  const env = { ...process.env, GIT_AUTHOR_DATE: "2026-01-02T12:00:00", GIT_COMMITTER_DATE: "2026-01-02T12:00:00", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const sh = (...a) => execFileSync("git", a, { cwd: dir, env, encoding: "utf8" });
  const write = (f, s) => fs.writeFileSync(path.join(dir, f), s);
  sh("init", "-q", "-b", "main"); write("a.py", "1"); write("gone.py", "1"); sh("add", "."); sh("commit", "-qm", "init");
  const pr = (n, msgs) => {
    sh("checkout", "-qb", `b${n}`);
    msgs.forEach((m, i) => { write("a.py", `v = ${n}${i}  # trimmed`); write("gone.py", `v = ${n}${i}  # trimmed`); sh("commit", "-qam", m); });
    sh("checkout", "-q", "main"); sh("merge", "-q", "--no-ff", `b${n}`, "-m", `Merge pull request #${n}`);
  };
  pr(1, ["add feature", "fix race in a"]); pr(2, ["fix race again"]);
  sh("mv", "a.py", "b.py"); sh("rm", "-q", "gone.py"); sh("commit", "-qm", "move");
  const r = history("2026-01-02", "2026-01-02", dir);
  const b = r.files.get("b.py");
  if (!b || b.prs.size !== 3 || b.commits.length !== 4) throw new Error(`self-test: rename not followed or PRs wrong: ${JSON.stringify(b && [...b.prs])}`);
  if (!r.dead.has("gone.py") || r.files.has("gone.py")) throw new Error("self-test: deleted file not skipped");
  const pre = (p, i) => r.preSites(p.commits[i].split(" ")[0], p.full);
  if (r.shotgun.length !== 1 || r.shotgun[0].c.s !== "fix race again") throw new Error(`self-test: shotgun wrong: ${JSON.stringify(r.shotgun)}`);
  if (pre(r.prs[1], 1) !== 0 || pre(r.prs[0], 0) !== 2) throw new Error("self-test: pre-PR hunks wrong (in-PR fix must be 0, fix of older code 2)");
  if (r.prs.length !== 2 || r.prs[0].commits.length !== 1 || r.prs[1].commits.length !== 2) throw new Error("self-test: PR mapping wrong");
  fs.rmSync(dir, { recursive: true });
  console.log("self-test ok");
}

if (process.argv[2] === "--self-test") selfTest();
else if (process.argv.length === 4 || process.argv[4] === "--commits") console.log(print(history(process.argv[2], process.argv[3]), process.argv[2], process.argv[3], process.argv[4] === "--commits"));
else { console.error("usage: history.mjs <start-date> <end-date> [--commits] | --self-test"); process.exit(1); }
