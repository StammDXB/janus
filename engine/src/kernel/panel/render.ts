import type { PanelLayout, PanelNode } from "./layout.js";
import type { PanelData } from "./data.js";

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function card(title: string, bodyHtml: string): string {
  return `<section class="card"><h2>${escapeHtml(title)}</h2>${bodyHtml}</section>`;
}

function renderKillswitch(d: PanelData, title: string): string {
  const state = d.killswitch.paused
    ? `<span class="bad">PAUSED</span> — ${escapeHtml(d.killswitch.reason)}`
    : `<span class="ok">ACTIVE</span>`;
  return card(title, `<p class="big">${state}</p>`);
}

function renderBudget(d: PanelData, title: string): string {
  const b = d.budget;
  return card(title, `<p class="big">${b.calls} / ${b.callCap} calls</p><p class="muted">${b.tokens} / ${b.tokenCap} tokens · ${escapeHtml(b.day)}</p>`);
}

function renderCoverage(d: PanelData, title: string): string {
  const c = d.coverage;
  const pct = Math.round(c.coverageRatio * 100);
  const verdict = c.pass ? `<span class="ok">PASS</span>` : `<span class="bad">FAIL</span>`;
  return card(title, `<p class="big">${pct}% gated · ${verdict}</p><p class="muted">${c.caseCount} cases · pass-rate ${Math.round(c.passRate * 100)}%</p>`);
}

function renderProposals(d: PanelData, title: string): string {
  if (d.proposals.length === 0) return card(title, `<p class="muted">(empty)</p>`);
  const rows = d.proposals
    .map((p) => `<li><code>${escapeHtml(p.id)}</code> — ${escapeHtml(p.intent)} <span class="tag">${escapeHtml(p.disposition)}</span></li>`)
    .join("");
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

function renderNode(node: PanelNode, d: PanelData): string {
  const title = node.title ?? node.type;
  switch (node.type) {
    case "killswitch-state": return renderKillswitch(d, title);
    case "budget-burn": return renderBudget(d, title);
    case "eval-coverage": return renderCoverage(d, title);
    case "proposal-inbox": return renderProposals(d, title);
    case "ledger-tail": return renderLedger(d, node, title);
    default: return card(title, `<p class="bad">unknown component "${escapeHtml(node.type)}"</p>`);
  }
}

const STYLE = `
:root{--bg:#0b0e14;--card:#141a24;--ink:#e6edf3;--muted:#8b98a9;--ok:#3fb950;--bad:#f85149;--tag:#1f6feb}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto}
header{padding:24px 28px;border-bottom:1px solid #222b38}header h1{margin:0;font-size:20px;letter-spacing:.3px}
main{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px;padding:24px 28px}
.card{background:var(--card);border:1px solid #222b38;border-radius:12px;padding:16px 18px}
.card h2{margin:0 0 10px;font-size:12px;text-transform:uppercase;letter-spacing:.12em;color:var(--muted)}
.big{font-size:20px;margin:.1em 0}.muted{color:var(--muted);font-size:13px}
.ok{color:var(--ok)}.bad{color:var(--bad)}
ul{margin:0;padding-left:18px}.ledger li{font-size:13px;list-style:none;margin-left:-18px;padding:2px 0;border-bottom:1px solid #1b2230}
code{background:#0d1320;padding:1px 5px;border-radius:5px}
.tag{background:var(--tag);color:#fff;font-size:11px;padding:1px 7px;border-radius:999px;margin-left:6px}
footer{padding:14px 28px;color:var(--muted);font-size:12px;border-top:1px solid #222b38}
`;

export function renderPanel(layout: PanelLayout, data: PanelData): string {
  const body = layout.panels.map((n) => renderNode(n, data)).join("\n");
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(layout.title)}</title><style>${STYLE}</style></head>`,
    `<body><header><h1>${escapeHtml(layout.title)}</h1></header>`,
    `<main>${body}</main>`,
    `<footer>Janus — local-first control panel · loopback-only, no remote exposure</footer>`,
    "</body></html>",
  ].join("\n");
}
