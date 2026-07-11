import type { PanelLayout, PanelNode } from "./layout.js";
import type { PanelData } from "./data.js";

// Copied from render.ts — not exported there, so duplicated here.
function escapeHtml(s: string): string {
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
  return card(
    title,
    `<p class="big">${b.calls} / ${b.callCap} calls</p>` +
      `<p class="muted">${b.tokens} / ${b.tokenCap} tokens · ${escapeHtml(b.day)}</p>` +
      `<p class="muted">$${b.costUSD.toFixed(4)} today (real)</p>`,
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

function renderProposals(d: PanelData, title: string): string {
  if (d.proposals.length === 0) return card(title, `<p class="muted">(empty)</p>`);
  const rows = d.proposals.map((p) => {
    return `<li><code>${escapeHtml(p.id)}</code> — ${escapeHtml(p.intent)} <span class="tag">${escapeHtml(p.disposition)}</span> ${proposalAction(p.disposition, p.id)}</li>`;
  }).join("");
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

function renderCockpitNode(node: PanelNode, d: PanelData): string {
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

function buildOperatorActions(): string {
  const actions = ["pause", "resume", "reflect", "reindex"];
  const btns = actions.map((a) => `<button data-action="${a}">${a.charAt(0).toUpperCase() + a.slice(1)}</button>`).join("");
  return `<div class="operator-actions">${btns}</div>`;
}

const STYLE = `
:root{--bg:#0b0e14;--card:#141a24;--ink:#e6edf3;--muted:#8b98a9;--ok:#3fb950;--bad:#f85149;--tag:#1f6feb}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto}
.layout{display:grid;grid-template-columns:3fr 2fr;height:100vh;overflow:hidden}
@media(max-width:700px){.layout{grid-template-columns:1fr;height:auto}}
#cockpit{overflow-y:auto;padding:20px}
#chat{display:flex;flex-direction:column;border-left:1px solid #222b38;overflow:hidden}
.cockpit-header{display:flex;align-items:center;justify-content:space-between;margin-bottom:16px}
.cockpit-header h1{margin:0;font-size:18px;letter-spacing:.3px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px}
.card{background:var(--card);border:1px solid #222b38;border-radius:12px;padding:16px 18px}
.card h2{margin:0 0 10px;font-size:12px;text-transform:uppercase;letter-spacing:.12em;color:var(--muted)}
.big{font-size:20px;margin:.1em 0}.muted{color:var(--muted);font-size:13px}
.ok{color:var(--ok)}.bad{color:var(--bad)}
ul{margin:0;padding-left:18px}.ledger li{font-size:13px;list-style:none;margin-left:-18px;padding:2px 0;border-bottom:1px solid #1b2230}
code{background:#0d1320;padding:1px 5px;border-radius:5px}
.tag{background:var(--tag);color:#fff;font-size:11px;padding:1px 7px;border-radius:999px;margin-left:6px}
.operator-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}
button{background:#1f2b3e;border:1px solid #2d3f5a;color:var(--ink);padding:6px 14px;border-radius:8px;cursor:pointer;font-size:13px}
button:hover{background:#253650}
.chat-header{padding:14px 16px;border-bottom:1px solid #222b38;display:flex;align-items:center;justify-content:space-between;flex-shrink:0;gap:8px}
.chat-header h2{margin:0;font-size:14px;font-weight:600;letter-spacing:.2px}
.chat-header .chat-realm{font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.1em}
.chat-header-actions{display:flex;align-items:center;gap:6px;margin-left:auto}
#thread-picker{background:#0d1320;border:1px solid #222b38;color:var(--ink);border-radius:6px;padding:4px 6px;font-size:12px;max-width:160px}
#new-chat-btn{padding:4px 10px;font-size:12px}
#chatlog{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:8px}
.chat-welcome{color:var(--muted);font-size:13px;line-height:1.6;padding:12px 14px;background:var(--card);border:1px solid #222b38;border-radius:10px;align-self:flex-start;max-width:90%}
.chat-footer{padding:12px;border-top:1px solid #222b38;display:flex;gap:8px;flex-shrink:0}
#chatinput{flex:1;background:#0d1320;border:1px solid #222b38;border-radius:8px;color:var(--ink);padding:8px 12px;font-size:14px}
#chatinput::placeholder{color:var(--muted)}
.msg{padding:6px 10px;border-radius:8px;font-size:14px;max-width:90%;word-break:break-word;white-space:pre-wrap}
.msg.user{background:#1f2b3e;align-self:flex-end}
.msg.janus{background:var(--card);border:1px solid #222b38;align-self:flex-start}
.toast{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);max-width:90%;padding:10px 16px;border-radius:10px;font-size:13px;z-index:50;box-shadow:0 6px 24px rgba(0,0,0,.45)}
.toast-ok{background:#15301c;border:1px solid var(--ok);color:#b9f0c4}
.toast-bad{background:#3a1416;border:1px solid var(--bad);color:#ffb4ad}
.toast[hidden]{display:none}
`;

function buildScript(token: string): string {
  return `
const TOKEN = "${token}";

function esc(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildCockpitHtml(d) {
  var sections = [];

  // Killswitch
  var ksState = d.killswitch && d.killswitch.paused
    ? '<span class="bad">PAUSED</span> &mdash; ' + esc(d.killswitch.reason)
    : '<span class="ok">ACTIVE</span>';
  sections.push('<section class="card"><h2>Killswitch</h2><p class="big">' + ksState + '</p></section>');

  // Budget
  if (d.budget) {
    var b = d.budget;
    sections.push('<section class="card"><h2>Budget (today)</h2>'
      + '<p class="big">' + esc(b.calls) + ' / ' + esc(b.callCap) + ' calls</p>'
      + '<p class="muted">' + esc(b.tokens) + ' / ' + esc(b.tokenCap) + ' tokens &middot; ' + esc(b.day) + '</p>'
      + '</section>');
  }

  // Coverage
  if (d.coverage) {
    var c = d.coverage;
    var pct = Math.round((c.coverageRatio || 0) * 100);
    var verdict = c.pass ? '<span class="ok">PASS</span>' : '<span class="bad">FAIL</span>';
    sections.push('<section class="card"><h2>Never-downgrade coverage</h2>'
      + '<p class="big">' + esc(pct) + '% gated &middot; ' + verdict + '</p>'
      + '<p class="muted">' + esc(c.caseCount) + ' cases &middot; pass-rate ' + esc(Math.round((c.passRate || 0) * 100)) + '%</p>'
      + '</section>');
  }

  // Autonomy dial (control/dial.json) — capability -> level (A0-A5)
  if (d.dial && d.dial.length) {
    var dialRows = d.dial.map(function(e) {
      return '<li><span class="muted">' + esc(e.capability) + '</span> <span class="tag">' + esc(e.level) + '</span></li>';
    }).join('');
    sections.push('<section class="card"><h2>Autonomy dial</h2><ul>' + dialRows + '</ul></section>');
  }

  // Proposals
  if (d.proposals) {
    var proposalRows = d.proposals.length === 0
      ? '<p class="muted">(empty)</p>'
      : '<ul>' + d.proposals.map(function(p) {
          var action = p.disposition === 'auto-merge-eligible'
            ? '<button data-action="approve-proposal" data-id="' + esc(p.id) + '">Approve</button>'
            : p.disposition === 'applied'
              ? '<span class="ok">✓ applied</span>'
              : '<span class="muted">awaiting review</span>';
          return '<li><code>' + esc(p.id) + '</code> &mdash; ' + esc(p.intent)
            + ' <span class="tag">' + esc(p.disposition) + '</span> ' + action + '</li>';
        }).join('') + '</ul>';
    sections.push('<section class="card"><h2>Proposal inbox</h2>' + proposalRows + '</section>');
  }

  // Ledger tail (last 15 newest-first)
  if (d.ledger) {
    var tail = d.ledger.slice(-15).reverse();
    var ledgerRows = tail.length === 0
      ? '<li class="muted">(empty)</li>'
      : tail.map(function(e) {
          return '<li><span class="muted">#' + esc(e.seq) + ' ' + esc(e.ts) + '</span>'
            + ' <b>[' + esc(e.type) + ']</b> ' + esc(e.detail) + '</li>';
        }).join('');
    sections.push('<section class="card"><h2>Autonomy ledger</h2><ul class="ledger">' + ledgerRows + '</ul></section>');
  }

  // Anticipation flight-deck
  if (d.anticipation) {
    var a = d.anticipation;
    var readinessPct = a.readiness != null ? Math.round(a.readiness * 100) + '%' : '—';
    var flightRows = '';
    if (a.items && a.items.length > 0) {
      flightRows = a.items.map(function(item) {
        var badge = item.kind === 'tray'
          ? '<span class="tag">tray</span>'
          : '<span class="tag">pred ' + Math.round((item.confidence || 0) * 100) + '%</span>';
        var feedbackBtns = item.kind === 'tray'
          ? ' <button data-action="feedback" data-up="true" data-outbox-id="' + esc(item.outboxId || '') + '">👍</button>'
            + ' <button data-action="feedback" data-up="false" data-outbox-id="' + esc(item.outboxId || '') + '">👎</button>'
          : '';
        return '<li>' + esc(item.title) + ' ' + badge + feedbackBtns + '</li>';
      }).join('');
      flightRows = '<ul>' + flightRows + '</ul>';
    } else {
      flightRows = '<p class="muted">(nothing anticipated yet)</p>';
    }
    sections.push('<section class="card"><h2>Flight Deck — what I&#39;m anticipating</h2>'
      + '<p class="muted">Readiness: ' + esc(readinessPct) + '</p>'
      + flightRows
      + '</section>');
  }

  return sections.join('\\n');
}

async function refreshState() {
  try {
    const res = await fetch("/api/state?token=" + TOKEN);
    if (!res.ok) return;
    const d = await res.json();
    const cockpit = document.getElementById("cockpit");
    if (!cockpit) return;
    cockpit.innerHTML =
      '<div class="cockpit-header"><h1>Janus Control Panel</h1></div>'
      + '<div class="cards">' + buildCockpitHtml(d) + '</div>';
  } catch (_) { /* network errors are non-fatal */ }
}

// Transient status banner so every action reports its outcome instead of
// failing silently. Lives outside #cockpit, so a state refresh never wipes it.
var toastTimer = null;
function showToast(msg, ok) {
  var el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.className = "toast " + (ok ? "toast-ok" : "toast-bad");
  el.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(function() { el.hidden = true; }, 6000);
}

// Event delegation — one listener survives innerHTML replacement
document.getElementById("cockpit").addEventListener("click", async function(evt) {
  var btn = evt.target.closest("[data-action]");
  if (!btn) return;
  const name = btn.getAttribute("data-action");
  const id = btn.getAttribute("data-id");
  const args = name === "feedback"
    ? { up: btn.getAttribute("data-up") === "true", outboxId: btn.getAttribute("data-outbox-id") || undefined }
    : id ? { id } : {};
  btn.disabled = true;
  try {
    const res = await fetch("/api/action?token=" + TOKEN, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, args }),
    });
    const r = await res.json().catch(function() { return {}; });
    if (r && r.ok === false) {
      showToast(r.detail || (name + " failed"), false);
    } else if (name === "approve-proposal") {
      showToast(r && r.detail ? r.detail : "Proposal approved", true);
    }
    await refreshState();
  } catch (_) {
    showToast("Couldn't reach Janus", false);
  }
});

// Operator action buttons outside cockpit (pause/resume/reflect/reindex)
document.querySelectorAll(".operator-actions [data-action]").forEach(function(btn) {
  btn.addEventListener("click", async function() {
    const name = btn.getAttribute("data-action");
    try {
      await fetch("/api/action?token=" + TOKEN, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, args: {} }),
      });
      await refreshState();
    } catch (_) { /* network errors are non-fatal */ }
  });
});

async function sendMessage() {
  const input = document.getElementById("chatinput");
  const msg = input.value.trim();
  if (!msg) return;
  input.value = "";
  const log = document.getElementById("chatlog");
  const userEl = document.createElement("div");
  userEl.className = "msg user";
  userEl.textContent = msg;
  log.appendChild(userEl);
  log.scrollTop = log.scrollHeight;
  try {
    const res = await fetch("/api/chat?token=" + TOKEN, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: msg }),
    });
    const d = await res.json();
    const replyEl = document.createElement("div");
    replyEl.className = "msg janus";
    replyEl.textContent = d.reply ?? "(no reply)";
    log.appendChild(replyEl);
    log.scrollTop = log.scrollHeight;
  } catch (_) {
    const errEl = document.createElement("div");
    errEl.className = "msg janus";
    errEl.textContent = "(error reaching Janus)";
    log.appendChild(errEl);
  }
}

document.getElementById("send-btn").addEventListener("click", sendMessage);

// Enter sends; Shift+Enter is left free for a future multi-line input.
document.getElementById("chatinput").addEventListener("keydown", function(evt) {
  if (evt.key === "Enter" && !evt.shiftKey) {
    evt.preventDefault();
    sendMessage();
  }
});

// Chat persistence — thread hydration, new-chat, reopen. Message bodies are
// always set via textContent (never innerHTML) — model- and corpus-derived
// text must not be interpreted as markup.
function renderChatMessage(role, content) {
  var el = document.createElement("div");
  el.className = "msg " + (role === "user" ? "user" : "janus");
  el.textContent = content;
  return el;
}

var WELCOME_HTML = '<div class="chat-welcome">Ask me anything, or tell me to do something &mdash; I can use your tools (skills, reminders, calendar, your goals).</div>';

// Always clears and rebuilds #chatlog — used whenever the active thread
// changes underneath us (new chat, reopen).
function replaceThreadLog(messages) {
  var log = document.getElementById("chatlog");
  if (!log) return;
  log.innerHTML = "";
  if (!messages || messages.length === 0) {
    log.innerHTML = WELCOME_HTML;
    return;
  }
  messages.forEach(function(m) { log.appendChild(renderChatMessage(m.role, m.content)); });
  log.scrollTop = log.scrollHeight;
}

async function loadActiveThread() {
  try {
    const res = await fetch("/api/chat?token=" + TOKEN);
    if (!res.ok) return;
    const d = await res.json();
    if (d.messages && d.messages.length > 0) replaceThreadLog(d.messages); // else keep the static welcome
  } catch (_) { /* network errors are non-fatal */ }
}

async function refreshThreadPicker() {
  var picker = document.getElementById("thread-picker");
  if (!picker) return;
  try {
    const res = await fetch("/api/chat/threads?token=" + TOKEN);
    if (!res.ok) return;
    const d = await res.json();
    picker.innerHTML = '<option value="">Threads&hellip;</option>';
    (d.threads || []).forEach(function(t) {
      var opt = document.createElement("option");
      opt.value = t.id;
      opt.textContent = (t.preview || "(empty)") + " \\u00b7 " + t.count;
      picker.appendChild(opt);
    });
  } catch (_) { /* network errors are non-fatal */ }
}

var newChatBtn = document.getElementById("new-chat-btn");
if (newChatBtn) {
  newChatBtn.addEventListener("click", async function() {
    try {
      await fetch("/api/chat/new?token=" + TOKEN, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      replaceThreadLog([]);
      await refreshThreadPicker();
    } catch (_) {
      showToast("Couldn't start a new chat", false);
    }
  });
}

var threadPicker = document.getElementById("thread-picker");
if (threadPicker) {
  threadPicker.addEventListener("change", async function() {
    var id = threadPicker.value;
    if (!id) return;
    try {
      const res = await fetch("/api/chat/open?token=" + TOKEN, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: id }),
      });
      const d = await res.json();
      replaceThreadLog(d.messages);
    } catch (_) {
      showToast("Couldn't reach Janus", false);
    }
  });
}

loadActiveThread();
refreshThreadPicker();

refreshState();
setInterval(refreshState, 4000);
`;
}

export function renderLivePanel(layout: PanelLayout, data: PanelData, token: string): string {
  const cockpitCards = layout.panels.map((n) => renderCockpitNode(n, data)).join("\n");
  const operatorActions = buildOperatorActions();
  const realm = (data as unknown as { realm?: string }).realm ?? "";
  const realmLabel = realm ? escapeHtml(String(realm)) : "";
  const chatRealmHtml = realmLabel ? `<span class="chat-realm">${realmLabel}</span>` : "";
  const welcomeMsg = "Ask me anything, or tell me to do something &mdash; I can use your tools (skills, reminders, calendar, your goals).";
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(layout.title)} — Live</title><style>${STYLE}</style></head>`,
    "<body><div class=\"layout\">",
    "<div id=\"cockpit\">",
    `<div class="cockpit-header"><h1>${escapeHtml(layout.title)}</h1></div>`,
    `<div class="cards">${cockpitCards}</div>`,
    operatorActions,
    "</div>",
    "<div id=\"chat\">",
    `<div class="chat-header"><h2>Chat with Janus</h2>${chatRealmHtml}<div class="chat-header-actions"><select id="thread-picker"><option value="">Threads&hellip;</option></select><button id="new-chat-btn">New chat</button></div></div>`,
    "<div id=\"chatlog\">",
    `<div class="chat-welcome">${welcomeMsg}</div>`,
    "</div>",
    "<div class=\"chat-footer\">",
    "<input id=\"chatinput\" type=\"text\" placeholder=\"Message Janus...\" />",
    "<button id=\"send-btn\">Send</button>",
    "</div>",
    "</div>",
    "</div>",
    "<div id=\"toast\" class=\"toast\" hidden></div>",
    `<script>${buildScript(token)}</script>`,
    "</body></html>",
  ].join("\n");
}
