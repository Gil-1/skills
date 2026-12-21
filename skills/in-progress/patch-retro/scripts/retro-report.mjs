#!/usr/bin/env node
// Checks a patch-retro report and renders it as HTML with Mermaid before/after diagrams.
// Usage: node retro-report.mjs <report.json> <out.html>   |   node retro-report.mjs --self-test
import fs from "node:fs";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
// Mermaid label text: its own entity codes keep quotes and brackets from ending the label
const mtext = (s) => String(s ?? "").replace(/"/g, "#quot;").replace(/</g, "#lt;").replace(/>/g, "#gt;");
const nid = (id) => `n_${String(id).replace(/\W/g, "_")}`;

function checkPanel(panel, warn) {
  const boxes = panel?.boxes ?? [], edges = panel?.edges ?? [], ids = new Set(boxes.map((b) => b.id));
  const linked = new Set(edges.flatMap(([f, t]) => [f, t]));
  if (boxes.length > 8) warn(`${boxes.length} boxes; aim for about 6`);
  if (edges.length > 10) warn(`${edges.length} arrows; draw only the calls that show the mechanism`);
  for (const b of boxes) {
    if (!linked.has(b.id)) warn(`box "${b.label}" has no arrow`);
    if (b.label.length > 20 || b.label.split(/\s+/).length > 3) warn(`label "${b.label}" is over 3 words or 20 characters`);
    if ((b.sub ?? "").length > 24) warn(`sub-label "${b.sub}" is over 24 characters`);
  }
  for (const [f, t] of edges) if (!ids.has(f) || !ids.has(t)) throw new Error(`edge ${f}->${t} names an unknown box`);
}

function mermaid(panel) {
  const lines = [`flowchart ${panel.dir ?? "LR"}`];
  for (const b of panel.boxes ?? []) {
    const head = b.badge ? `${mtext(b.label)} (${b.badge})` : mtext(b.label);
    lines.push(`  ${nid(b.id)}["<b>${head}</b>${b.sub ? `<br/><small>${mtext(b.sub)}</small>` : ""}"]${b.state ? `:::${b.state}` : ""}`);
  }
  for (const [f, t, l] of panel.edges ?? []) lines.push(`  ${nid(f)} -->${l ? `|"${mtext(l)}"|` : ""} ${nid(t)}`);
  lines.push("  classDef red fill:#fde8e8,stroke:#d33,stroke-width:2px", "  classDef green fill:#e6f4ea,stroke:#2e8b57,stroke-width:2px");
  return `<pre class="mermaid">${esc(lines.join("\n"))}</pre>`;
}

// counts and the keep rule come from the episode rows, never from prose
function counts(p) {
  const n = (m) => (p.episodes ?? []).filter((e) => e.mark === m).length, pv = n("prevented"), am = n("amplified");
  return { pv, am, keep: pv >= 2 || (pv >= 1 && am >= 2), text: `${pv} prevented, ${am} amplified${p.singlePR ? " · single PR" : ""}` };
}

export function render(report, warn = (m) => console.warn("warn:", m)) {
  const proposals = report.proposals ?? [];
  proposals.forEach((p, i) => {
    const w = (m) => warn(`#${i + 1}: ${m}`), c = counts(p);
    checkPanel(p.before, (m) => w(`before: ${m}`)); checkPanel(p.after, (m) => w(`after: ${m}`));
    if (!/^[SML]$/.test(p.cost)) w(`cost "${p.cost}" must be S, M, or L; put conditions in risk`);
    if (!c.keep) w(`${c.text} misses the keep rule; move it to Below threshold`);
    const badges = (p.before?.boxes ?? []).reduce((t, b) => t + (b.badge ?? 0), 0);
    if (badges && badges !== c.pv) w(`badges add up to ${badges} but ${c.pv} episodes are prevented`);
    if (c.pv && !(p.before?.boxes ?? []).some((b) => b.state === "red")) w("before: no red box, but episodes are prevented");
    for (const e of p.episodes ?? []) if (!["prevented", "amplified", "no"].includes(e.mark)) w(`episode mark "${e.mark}" is not prevented, amplified or no`);
    const sig = (panel) => new Set((panel?.edges ?? []).map(([f, t, l]) => `${f}>${t}:${l ?? ""}`)), sb = sig(p.before), sa = sig(p.after);
    const changed = [...sb].filter((e) => !sa.has(e)).length + [...sa].filter((e) => !sb.has(e)).length;
    if (changed < 2) w("before and after differ by fewer than 2 arrows; show what the change moves (e.g. the store that gets one writer)");
    const called = (panel) => new Set((panel?.edges ?? []).map(([, t]) => t)), before = called(p.before), after = called(p.after);
    for (const b of p.after?.boxes ?? []) if (before.has(b.id) && !after.has(b.id)) w(`after: "${b.label}" lost its caller; drop it or keep an arrow into it`);
  });
  // a commit may serve several classes or failures, but is never both evidence and noise
  const text = JSON.stringify([proposals, report.lists ?? {}]);
  for (const f of report.ranked ?? []) if (!text.includes(f)) warn(`ranked file ${f} is not named in any proposal or list line`);
  const used = new Map();
  proposals.forEach((p, i) => { for (const e of p.episodes ?? []) for (const h of e.hashes ?? []) used.set(h.slice(0, 7), `#${i + 1}`); });
  for (const line of report.lists?.Noise ?? []) for (const h of String(line).match(/\b[0-9a-f]{7,40}\b/g) ?? []) if (used.has(h.slice(0, 7))) warn(`${h} is evidence in ${used.get(h.slice(0, 7))} and also listed as noise`);
  const rows = proposals.map((p, i) => `
<section><div class="pair"><div><h3>Before</h3>${mermaid(p.before)}</div><div><h3>After</h3>${mermaid(p.after)}</div></div>
<p class="cap"><b>#${i + 1} ${esc(p.title)}</b> · ${esc(p.change)}<br>Cost ${esc(p.cost)} · ${esc(p.risk)}<br>${counts(p).text}</p><details><summary>${(p.episodes ?? []).length} episodes</summary><ul>${(p.episodes ?? []).map((e) => `<li><b>${esc(e.mark)}</b> <code>${esc((e.hashes ?? []).join(" "))}</code> ${esc(e.defect)}: ${esc(e.reason)}</li>`).join("")}</ul></details></section>`);
  const lists = Object.entries(report.lists ?? {}).filter(([, v]) => v?.length)
    .map(([k, v]) => `<h4>${esc(k)}</h4><ul>${v.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`).join("");
  // in lavish, the user ticks proposals and the choice goes back to the agent; elsewhere they answer in chat
  const pick = proposals.length ? `<form id="pick" data-lavish-question="patch-retro"><h4>Which to take?</h4>${proposals.map((p, i) => `<label><input type="checkbox" name="p" value="${i + 1}" data-label="${esc(p.title)}"> #${i + 1} ${esc(p.title)} (cost ${esc(p.cost)})</label>`).join("")}<button type="submit">Send choice</button></form>` : `<p class="none">No structural fix earned its place this window.</p>`;
  return `<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,"><title>${esc(report.title)}</title><style>
body{font:14px system-ui,sans-serif;margin:24px;color:#223;background:#fafbfc}section{background:#fff;border:1px solid #dde2ea;border-radius:8px;padding:12px 16px;margin:14px 0}
.pair{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:28px}h3{font-size:11px;letter-spacing:.08em;color:#778;margin:4px 0}.cap{font-size:12px;color:#445;line-height:1.6}
pre.mermaid{background:none;margin:0;text-align:center}.sub{color:#667;font-size:12px}.none{font-size:18px;font-weight:600}h4{margin:18px 0 4px}li{font-size:12px;margin:3px 0}
code{background:#eef1f5;padding:1px 4px;border-radius:3px}details{font-size:12px;color:#445}summary{cursor:pointer}#pick label{display:block;margin:4px 0}#pick button{margin-top:8px}
</style></head><body><h2>${esc(report.title)}</h2><p class="sub">${esc(report.subtitle)}</p>${rows.join("")}${pick}${lists}
<script type="module">
import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs";
mermaid.initialize({ startOnLoad: true, theme: "neutral", flowchart: { htmlLabels: true } });
const form = document.getElementById("pick");
if (form && !window.lavish) form.querySelector("button").remove();
form?.addEventListener("submit", (e) => {
  e.preventDefault();
  const items = [...form.querySelectorAll("input:checked")].map((i) => ({ id: i.value, label: i.dataset.label }));
  window.lavish?.queuePrompt(items.length ? "Take patch-retro proposals " + items.map((i) => "#" + i.id).join(", ") : "Take none of the patch-retro proposals", { tag: "choice", element: form, data: { items } });
});
</script></body></html>`;
}

function selfTest() {
  const panel = { boxes: [
    { id: "a", label: "claim", state: "red", badge: 2 }, { id: "b", label: "finish", state: "red", badge: 1 },
    { id: "c", label: "cancel" }, { id: "t", label: 'jobs "table"', sub: "one owner" },
  ], edges: [["a", "t"], ["b", "t"], ["c", "t"], ["a", "c"]] };
  const episodes = [{ mark: "prevented", hashes: ["a1"] }, { mark: "prevented", hashes: ["b2"] }, { mark: "prevented", hashes: ["d4"] }, { mark: "amplified", hashes: ["c3"] }];
  const warns = [], html = render({ title: "t", proposals: [{ title: "p", cost: "S", episodes, before: panel, after: { ...panel, edges: [["a", "t"], ["b", "t", "trims"], ["c", "t"], ["b", "c"]] } }], lists: { noise: ["n"] } }, (m) => warns.push(m));
  if (warns.length) throw new Error(`self-test warnings: ${warns.join("; ")}`);
  if (!html.includes("n_a --&gt; n_t") || !html.includes("--&gt;|&quot;trims&quot;| n_t") || !html.includes("jobs #quot;table#quot;") || !html.includes(":::red")) throw new Error("self-test: mermaid source wrong");
  if (!html.includes("3 prevented, 1 amplified") || !html.includes("noise")) throw new Error("self-test: counts or lists missing");
  const bad = [];
  render({ title: "t", proposals: [{ title: "p", episodes: [{ mark: "prevented" }], before: { boxes: [{ id: "a", label: "alone box" }] }, after: panel }] }, (m) => bad.push(m));
  for (const want of ["no arrow", "no red box", "keep rule", "must be S"]) if (!bad.some((m) => m.includes(want))) throw new Error(`self-test: "${want}" warning not raised`);
  const same = [];
  render({ title: "t", proposals: [{ title: "p", cost: "S", episodes, before: panel, after: panel }] }, (m) => same.push(m));
  const dup = [];
  render({ title: "t", proposals: [{ title: "p", cost: "S", episodes: [...episodes, { mark: "no", hashes: ["abc1234"] }], before: panel, after: panel }], ranked: ["src/x.py"], lists: { Noise: ["abc1234 iteration"], "Check candidates": ["pattern: a1 b2"] } }, (m) => dup.push(m));
  if (dup.filter((m) => m.includes("also listed as noise")).length !== 1) throw new Error("self-test: noise-duplicate warning wrong");
  if (!dup.some((m) => m.includes("ranked file src/x.py"))) throw new Error("self-test: ranked coverage not checked");
  if (!same.some((m) => m.includes("fewer than 2 arrows"))) throw new Error("self-test: same-arrows warning not raised");
  console.log("self-test ok");
}

if (process.argv[2] === "--self-test") selfTest();
else if (process.argv.length === 4) {
  let n = 0;
  fs.writeFileSync(process.argv[3], render(JSON.parse(fs.readFileSync(process.argv[2], "utf8")), (m) => { n++; console.warn("warn:", m); }));
  console.log(`report written to ${process.argv[3]}`);
  if (n) { console.error(`${n} warning(s): fix them and render again`); process.exit(2); }
} else { console.error("usage: retro-report.mjs <report.json> <out.html> | --self-test"); process.exit(1); }
