// engine/src/kernel/panel/client-script.ts
// Page JS for the conversation-first live panel (D1/D2/D3/D5/D6). Split out
// of render-live.ts to keep that file under the 800-line file-size law —
// a plain template-literal constant with no token interpolation (D4: the
// loopback token never appears here; auth rides the HttpOnly cookie).
export const CLIENT_JS = `
// --- live status (D3): drives both the truth-strip chip and the inline
// conversation status line. SSE enriches with tool names; sendMessage()
// itself sets/clears activity so the indicator still works if SSE is dead.
function setActivity(text) {
  var chip = document.getElementById("strip-activity");
  var line = document.getElementById("status-line");
  if (chip) { chip.textContent = text || ""; chip.hidden = !text; }
  if (line) { line.textContent = text || ""; line.hidden = !text; }
}

if (window.EventSource) {
  var es = new EventSource("/api/events");
  es.onmessage = function(evt) {
    try {
      var e = JSON.parse(evt.data);
      if (e.type === "chat-start") setActivity("Janus is thinking\\u2026");
      else if (e.type === "chat-tool") setActivity("Using tool: " + (e.tool || "") + "\\u2026");
      else if (e.type === "chat-done" || e.type === "chat-error") setActivity(null);
    } catch (_) { /* malformed SSE payload is non-fatal */ }
  };
}

// Single renderer: the server builds every cockpit card and the truth-strip
// state region. The client only asks for fresh html and swaps it in — never
// the whole strip (that would drop the activity chip mid-flight).
async function refreshState() {
  try {
    const res = await fetch("/api/cockpit");
    if (!res.ok) return;
    const d = await res.json();
    const cards = document.querySelector("#cockpit .cards");
    if (cards) cards.innerHTML = d.html;
    const stripState = document.getElementById("strip-state");
    if (stripState && d.strip) stripState.innerHTML = d.strip;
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

// One delegated listener on the whole document handles every data-action
// button on the page: cockpit cards (pause/resume, approve-proposal,
// feedback), the truth-strip pause/resume pill, and the operator-actions row.
async function handleActionClick(evt) {
  var btn = evt.target.closest("[data-action]");
  if (!btn) return;
  var c = btn.getAttribute("data-confirm");
  if (c && !window.confirm(c)) return;
  const name = btn.getAttribute("data-action");
  const id = btn.getAttribute("data-id");
  const diffSha = btn.getAttribute("data-diff-sha");
  const cap = btn.getAttribute("data-cap");
  const costcap = btn.getAttribute("data-costcap");
  const domain = btn.getAttribute("data-domain");
  var args;
  if (name === "feedback") {
    args = { up: btn.getAttribute("data-up") === "true", outboxId: btn.getAttribute("data-outbox-id") || undefined };
  } else if (name === "set-budget") {
    args = costcap ? { dailyCostCapUSD: parseFloat(costcap) } : { dailyCallCap: cap ? parseInt(cap, 10) : undefined };
  } else if (name === "web-allow") {
    const promptedDomain = window.prompt("Allow which domain? (e.g. docs.anthropic.com, *.example.com, or * for open web)");
    if (!promptedDomain) return;
    args = { domain: promptedDomain };
  } else if (name === "web-remove") {
    args = { domain: domain };
  } else if (id) {
    args = diffSha ? { id: id, diffSha256: diffSha } : { id: id };
  } else {
    args = {};
  }
  btn.disabled = true;
  try {
    const res = await fetch("/api/action", {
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
  } finally {
    btn.disabled = false;
  }
}
document.body.addEventListener("click", handleActionClick);

// Cockpit drawer — closed by default everywhere, toggled state persisted
// across reloads via localStorage (D1).
var cockpitEl = document.getElementById("cockpit");
var cockpitToggle = document.getElementById("cockpit-toggle");
function setCockpitOpen(open) {
  if (!cockpitEl) return;
  cockpitEl.setAttribute("data-open", open ? "true" : "false");
  if (cockpitToggle) cockpitToggle.setAttribute("aria-expanded", open ? "true" : "false");
  try { window.localStorage.setItem("janusCockpit", open ? "1" : "0"); } catch (_) { /* storage unavailable */ }
}
if (cockpitToggle) {
  cockpitToggle.addEventListener("click", function() {
    setCockpitOpen(!(cockpitEl && cockpitEl.getAttribute("data-open") === "true"));
  });
}
try {
  if (window.localStorage.getItem("janusCockpit") === "1") setCockpitOpen(true);
} catch (_) { /* storage unavailable */ }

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
  setActivity("Janus is thinking\\u2026");
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: msg }),
    });
    const d = await res.json();
    const replyEl = document.createElement("div");
    if (d.ok === false) {
      replyEl.className = "msg error";
      replyEl.textContent = d.error || "Something went wrong";
    } else {
      replyEl.className = "msg janus";
      // Server-sanitized only (D5) — never innerHTML from raw model text.
      replyEl.innerHTML = d.replyHtml || "";
    }
    log.appendChild(replyEl);
    log.scrollTop = log.scrollHeight;
  } catch (_) {
    const errEl = document.createElement("div");
    errEl.className = "msg error";
    errEl.textContent = "Couldn't reach Janus \\u2014 is the panel daemon running?";
    log.appendChild(errEl);
  } finally {
    setActivity(null);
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

// Chat persistence — thread hydration, new-chat, reopen. User turns are
// always textContent; assistant turns use the server-rendered html field
// (D5) — model- and corpus-derived text must never be interpreted as markup.
function renderChatMessage(m) {
  var el = document.createElement("div");
  if (m.role === "user") {
    el.className = "msg user";
    el.textContent = m.content;
  } else {
    el.className = "msg janus";
    el.innerHTML = m.html || "";
  }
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
  messages.forEach(function(m) { log.appendChild(renderChatMessage(m)); });
  log.scrollTop = log.scrollHeight;
}

async function loadActiveThread() {
  try {
    const res = await fetch("/api/chat");
    if (!res.ok) return;
    const d = await res.json();
    if (d.messages && d.messages.length > 0) replaceThreadLog(d.messages); // else keep the static welcome
  } catch (_) { /* network errors are non-fatal */ }
}

async function refreshThreadPicker() {
  var picker = document.getElementById("thread-picker");
  if (!picker) return;
  try {
    const res = await fetch("/api/chat/threads");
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
      await fetch("/api/chat/new", {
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
      const res = await fetch("/api/chat/open", {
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
