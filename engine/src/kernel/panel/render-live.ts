import type { PanelLayout, PanelNode } from "./layout.js";
import type { EngineProposalCard, PanelData } from "./data.js";
import type { VerifyEvidence } from "../selfrepair/verify.js";
import { escapeHtml } from "./render.js";
import { PANEL_STYLE } from "./style.js";
import { CLIENT_JS } from "./client-script.js";

function card(title: string, bodyHtml: string): string {
  return `<section class="card"><h2>${escapeHtml(title)}</h2>${bodyHtml}</section>`;
}

function renderKillswitch(d: PanelData, title: string): string {
  const state = d.killswitch.paused
    ? `<span class="bad">PAUSED</span> — ${escapeHtml(d.killswitch.reason)}`
    : `<span class="ok">ACTIVE</span>`;
  // The control sits on the thing it controls — Pause/Resume live on this
  // card, not only in the bottom operator-actions row.
  const button = d.killswitch.paused
    ? `<button data-action="resume" data-confirm="Resume Janus?">Resume</button>`
    : `<button data-action="pause" data-confirm="Pause Janus? No model calls will run until you resume.">Pause</button>`;
  return card(title, `<p class="big">${state}</p><p>${button}</p>`);
}

function renderBudget(d: PanelData, title: string): string {
  const b = d.budget;
  // Daily call cap control: ±50, floored at 1 so a click never proposes a
  // non-positive cap (set-budget's own validation would refuse it anyway).
  const capDown = Math.max(1, b.callCap - 50);
  const capUp = b.callCap + 50;
  // Cost cap ±$10, floored at $1 — the cost cap is the one operators actually
  // hit, and (with the governed-port thunk) an edit applies without a restart.
  const costDown = Math.max(1, b.costCap - 10);
  const costUp = b.costCap + 10;
  return card(
    title,
    `<p class="big">${b.calls} / ${b.callCap} calls</p>` +
      `<p class="muted">${b.tokens} / ${b.tokenCap} tokens · ${escapeHtml(b.day)}</p>` +
      `<p class="muted">$${b.costUSD.toFixed(4)} of $${b.costCap} today (real)</p>` +
      `<p>Daily call cap: <b>${b.callCap}</b> ` +
      `<button data-action="set-budget" data-cap="${capDown}">− 50</button> ` +
      `<button data-action="set-budget" data-cap="${capUp}">＋ 50</button></p>` +
      `<p>Daily cost cap: <b>$${b.costCap}</b> ` +
      `<button data-action="set-budget" data-costcap="${costDown}">− $10</button> ` +
      `<button data-action="set-budget" data-costcap="${costUp}">＋ $10</button></p>`,
  );
}

// Governed web-fetch control (S7) — mirrors `janus web enable|disable|allow|list`.
// `d.web` is required on PanelData but rendered defensively (`?? { enabled:
// false, hosts: [] }`), same convention as renderAnticipation, so a hand-built
// test fixture that predates this card never crashes the renderer.
function renderWeb(d: PanelData, title: string): string {
  const web = d.web ?? { enabled: false, hosts: [] };
  const state = web.enabled ? `<span class="ok">ENABLED</span>` : `<span class="bad">DISABLED</span>`;
  const toggle = web.enabled
    ? `<button data-action="web-disable" data-confirm="Disable web egress?">Disable</button>`
    : `<button data-action="web-enable">Enable</button>`;
  const hostRows = web.hosts
    .map((h) => `<li><code>${escapeHtml(h)}</code> <button data-action="web-remove" data-domain="${escapeHtml(h)}">Remove</button></li>`)
    .join("");
  const hostsBody = web.hosts.length > 0 ? `<ul>${hostRows}</ul>` : `<p class="muted">(no hosts allowlisted)</p>`;
  return card(
    title,
    `<p class="big">${state}</p><p>${toggle}</p>${hostsBody}` +
      `<p><button data-action="web-allow">Allow domain</button></p>`,
  );
}

function renderCoverage(d: PanelData, title: string): string {
  const c = d.coverage;
  const pct = Math.round(c.coverageRatio * 100);
  const verdict = c.pass ? `<span class="ok">PASS</span>` : `<span class="bad">FAIL</span>`;
  return card(title, `<p class="big">${pct}% gated · ${verdict}</p><p class="muted">${c.caseCount} cases · pass-rate ${Math.round(c.passRate * 100)}%</p>`);
}

// Only an auto-merge-eligible proposal can actually be applied from the panel —
// non-eligible ones had their worktree removed at propose time, so an Approve
// button there is a dead no-op. Show the button only when it can succeed.
function proposalAction(disposition: string, id: string): string {
  if (disposition === "auto-merge-eligible") {
    return `<button data-action="approve-proposal" data-id="${escapeHtml(id)}">Approve</button>`;
  }
  if (disposition === "applied") return `<span class="ok">✓ applied</span>`;
  return `<span class="muted">awaiting review</span>`;
}

// Four fixed evidence chips (§1.5, Task 12) — order matches VerifyEvidence's
// four checks (T6): build, red-proof, no-new-red, tamper guard.
function evidenceChips(ev: VerifyEvidence): string {
  const chip = (label: string, ok: boolean) =>
    `<span class="tag ${ok ? "ok" : "bad"}">${escapeHtml(label)} ${ok ? "✓" : "✗"}</span>`;
  return (
    chip("build", ev.build.ok) +
    chip("red-proof", ev.redProof.ok) +
    chip("no-new-red", ev.noNewRed.ok) +
    chip("tamper", ev.tamperGuard.ok)
  );
}

// A tampered card carries only `id` — every field an Approve button or a
// diff view could act on was stripped upstream (gatherEngineProposals) the
// instant its HMAC failed to verify. Render it as inert and unverifiable,
// never as an approvable row.
function renderEngineProposalRow(p: EngineProposalCard): string {
  if (p.tampered) {
    return `<li><code>${escapeHtml(p.id)}</code> <span class="tag engine">engine</span> ` +
      `<span class="bad">tampered — cannot verify, refusing to render</span></li>`;
  }
  const action = p.disposition === "applied"
    ? `<span class="ok">✓ applied</span>`
    : `<button data-action="approve-proposal" data-id="${escapeHtml(p.id)}" data-diff-sha="${escapeHtml(p.diffSha256 ?? "")}">Approve</button>` +
      ` <button data-action="reject-proposal" data-id="${escapeHtml(p.id)}">Reject</button>`;
  const tryIt = p.candidateUrl
    ? ` <a href="${escapeHtml(p.candidateUrl)}" target="_blank" rel="noopener">Try it →</a>`
    : "";
  const evidence = p.evidence ? evidenceChips(p.evidence) : "";
  const diff = `<details><summary>diff</summary><pre>${escapeHtml(p.diff ?? "")}</pre></details>`;
  return `<li><code>${escapeHtml(p.id)}</code> — ${escapeHtml(p.intent ?? "")} <span class="tag engine">engine</span> ` +
    `${evidence}${tryIt} ${diff} ${action}</li>`;
}

function renderProposals(d: PanelData, title: string): string {
  const engineRows = (d.engineProposals ?? []).map(renderEngineProposalRow);
  if (d.proposals.length === 0 && engineRows.length === 0) return card(title, `<p class="muted">(empty)</p>`);
  const rows = d.proposals.map((p) => {
    // Reject shows unconditionally, unlike proposalAction's Approve — even a
    // must-propose/needs-review card is still rejectable, never a dead-only "awaiting review".
    const reject = `<button data-action="reject-proposal" data-id="${escapeHtml(p.id)}">Reject</button>`;
    return `<li><code>${escapeHtml(p.id)}</code> — ${escapeHtml(p.intent)} <span class="tag">${escapeHtml(p.disposition)}</span> ${proposalAction(p.disposition, p.id)} ${reject}</li>`;
  }).join("") + engineRows.join("");
  return card(title, `<ul>${rows}</ul>`);
}

function renderLedger(d: PanelData, node: PanelNode, title: string): string {
  const limit = node.limit ?? 10;
  const rows = d.ledger
    .slice(-limit)
    .reverse()
    .map((e) => `<li><span class="muted">#${e.seq} ${escapeHtml(e.ts)}</span> <b>[${escapeHtml(e.type)}]</b> ${escapeHtml(e.detail)}</li>`)
    .join("");
  return card(title, `<ul class="ledger">${rows || '<li class="muted">(empty)</li>'}</ul>`);
}

// Autonomy dial (control/dial.json) — capability -> level (A0-A5).
function renderDial(d: PanelData, title: string): string {
  const dial = d.dial ?? [];
  if (dial.length === 0) return card(title, `<p class="muted">(empty)</p>`);
  const rows = dial
    .map((e) => `<li><span class="muted">${escapeHtml(e.capability)}</span> <span class="tag">${escapeHtml(e.level)}</span></li>`)
    .join("");
  return card(title, `<ul>${rows}</ul>`);
}

// Anticipation flight-deck — readiness score + tray/prediction items. `d.anticipation`
// is required on PanelData, but rendered defensively (`?? { readiness: null, items: [] }`)
// so a caller mid-migration (or a hand-built test fixture) never crashes the renderer.
function renderAnticipation(d: PanelData, title: string): string {
  const a = d.anticipation ?? { readiness: null, items: [] };
  const readinessPct = a.readiness != null ? `${Math.round(a.readiness * 100)}%` : "—";
  let body: string;
  if (a.items && a.items.length > 0) {
    const rows = a.items
      .map((item) => {
        const badge = item.kind === "tray"
          ? `<span class="tag">tray</span>`
          : `<span class="tag">pred ${Math.round((item.confidence ?? 0) * 100)}%</span>`;
        const feedbackBtns = item.kind === "tray"
          ? ` <button data-action="feedback" data-up="true" data-outbox-id="${escapeHtml(item.outboxId ?? "")}">👍</button>` +
            ` <button data-action="feedback" data-up="false" data-outbox-id="${escapeHtml(item.outboxId ?? "")}">👎</button>`
          : "";
        return `<li>${escapeHtml(item.title)} ${badge}${feedbackBtns}</li>`;
      })
      .join("");
    body = `<ul>${rows}</ul>`;
  } else {
    body = `<p class="muted">(nothing anticipated yet)</p>`;
  }
  return card(title, `<p class="muted">Readiness: ${escapeHtml(readinessPct)}</p>${body}`);
}

// Exported so server-core.ts's GET /api/cockpit route can render the same
// layout-governed markup the initial page load and the live-refresh poll use —
// a single renderer, not a duplicated client-side copy.
export function renderCockpitNode(node: PanelNode, d: PanelData): string {
  const title = node.title ?? node.type;
  switch (node.type) {
    case "killswitch-state": return renderKillswitch(d, title);
    case "budget-burn": return renderBudget(d, title);
    case "eval-coverage": return renderCoverage(d, title);
    case "proposal-inbox": return renderProposals(d, title);
    case "ledger-tail": return renderLedger(d, node, title);
    case "autonomy-dial": return renderDial(d, title);
    case "anticipation-flight-deck": return renderAnticipation(d, title);
    default: return card(title, `<p class="bad">unknown component "${escapeHtml(node.type)}"</p>`);
  }
}

function buildOperatorActions(): string {
  // pause/resume now live on the Killswitch card itself (renderKillswitch) —
  // no duplicate buttons here.
  const actions = ["reflect", "reindex"];
  const btns = actions.map((a) => `<button data-action="${a}">${a.charAt(0).toUpperCase() + a.slice(1)}</button>`).join("");
  return `<div class="operator-actions">${btns}</div>`;
}

// Truth strip content: the killswitch pill + Pause/Resume button, and the
// budget chip. Exported so GET /api/cockpit (D1) can send the same
// server-rendered fragment the initial page load uses — one renderer for
// both the first paint and the 4s live-refresh poll, mirroring
// renderCockpitNode's single-renderer contract for the cards.
export function renderTruthStrip(d: PanelData): string {
  const state = d.killswitch.paused
    ? `<span class="bad">PAUSED</span> — ${escapeHtml(d.killswitch.reason)}`
    : `<span class="ok">ACTIVE</span>`;
  const button = d.killswitch.paused
    ? `<button data-action="resume" data-confirm="Resume Janus?">Resume</button>`
    : `<button data-action="pause" data-confirm="Pause Janus? No model calls will run until you resume.">Pause</button>`;
  const b = d.budget;
  const waiting = (d.anticipation?.items ?? []).filter((i) => i.kind === "tray").length;
  const waitingHtml = waiting > 0 ? `<span id="strip-waiting">${waiting} waiting for you</span>` : "";
  return [
    `<span id="strip-kill">${state} ${button}</span>`,
    `<span id="strip-budget">$${b.costUSD.toFixed(4)} &middot; ${b.calls}/${b.callCap} calls</span>`,
    waitingHtml,
  ].join("");
}

function buildTruthStrip(layout: PanelLayout, data: PanelData): string {
  const realm = (data as unknown as { realm?: string }).realm ?? "";
  const realmLabel = realm ? escapeHtml(String(realm)) : "";
  const chatRealmHtml = realmLabel ? `<span class="chat-realm">${realmLabel}</span>` : "";
  return [
    '<header id="truth-strip">',
    `<span class="brand">${escapeHtml(layout.title)}</span>`,
    chatRealmHtml,
    `<span id="strip-state">${renderTruthStrip(data)}</span>`,
    '<span id="strip-activity" class="activity" hidden></span>',
    '<button id="cockpit-toggle" aria-expanded="false">Cockpit</button>',
    "</header>",
  ].join("");
}

function buildConversation(): string {
  const welcomeMsg = "Ask me anything, or tell me to do something &mdash; I can use your tools (skills, reminders, calendar, your goals).";
  return [
    '<main id="conversation">',
    '<div class="chat-header"><h2>Chat with Janus</h2><select id="thread-picker"><option value="">Threads&hellip;</option></select><button id="new-chat-btn">New chat</button></div>',
    `<div id="chatlog"><div class="chat-welcome">${welcomeMsg}</div></div>`,
    '<div id="status-line" hidden></div>',
    '<div class="chat-footer"><input id="chatinput" type="text" placeholder="Message Janus..." /><button id="send-btn">Send</button></div>',
    "</main>",
  ].join("");
}

function buildCockpit(layout: PanelLayout, data: PanelData): string {
  const cockpitCards = layout.panels.map((n) => renderCockpitNode(n, data)).join("\n");
  // Web control card is not layout-governed (unlike the catalog-driven cards
  // above) — it always renders, mirroring how the truth-strip budget chip
  // and operator-actions row sit outside the layout system.
  return [
    '<aside id="cockpit" data-open="false">',
    `<div class="cards">${cockpitCards}${renderWeb(data, "Web")}</div>`,
    buildOperatorActions(),
    "</aside>",
  ].join("");
}

export function renderLivePanel(layout: PanelLayout, data: PanelData): string {
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(layout.title)} — Live</title><style>${PANEL_STYLE}</style></head>`,
    "<body>",
    buildTruthStrip(layout, data),
    buildConversation(),
    buildCockpit(layout, data),
    '<div id="toast" class="toast" hidden></div>',
    `<script>${CLIENT_JS}</script>`,
    "</body></html>",
  ].join("\n");
}
