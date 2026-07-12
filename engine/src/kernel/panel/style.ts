// engine/src/kernel/panel/style.ts
// CSS for the conversation-first live panel (D1/D6). Split out of
// render-live.ts to keep that file well under the 800-line file-size law —
// a plain string constant, no token interpolation.
export const PANEL_STYLE = `
:root{--bg:#0b0e14;--card:#141a24;--ink:#e6edf3;--muted:#8b98a9;--ok:#3fb950;--bad:#f85149;--tag:#1f6feb;--strip-h:52px}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto}
body{display:grid;grid-template-rows:auto 1fr;height:100vh;overflow:hidden}

/* Truth strip — always visible without scrolling; wraps rather than hides. */
#truth-strip{grid-row:1;display:flex;flex-wrap:wrap;align-items:center;gap:10px;min-height:var(--strip-h);padding:8px 16px;border-bottom:1px solid #222b38}
#truth-strip .brand{font-weight:600;letter-spacing:.3px}
#truth-strip .chat-realm{font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.1em}
#truth-strip .activity{font-size:12px;color:var(--muted)}
#strip-state{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
#cockpit-toggle{margin-left:auto}

/* Conversation — the largest element, a centered column on desktop. */
#conversation{grid-row:2;display:flex;flex-direction:column;overflow:hidden;width:100%;max-width:860px;margin:0 auto}
.chat-header{padding:12px 16px;border-bottom:1px solid #222b38;display:flex;align-items:center;justify-content:space-between;flex-shrink:0;gap:8px}
.chat-header h2{margin:0;font-size:14px;font-weight:600;letter-spacing:.2px}
#thread-picker{background:#0d1320;border:1px solid #222b38;color:var(--ink);border-radius:6px;padding:4px 6px;font-size:12px;max-width:160px}
#new-chat-btn{padding:4px 10px;font-size:12px}
#chatlog{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:8px}
.chat-welcome{color:var(--muted);font-size:13px;line-height:1.6;padding:12px 14px;background:var(--card);border:1px solid #222b38;border-radius:10px;align-self:flex-start;max-width:90%}
#status-line{padding:4px 16px;font-size:12px;color:var(--muted);flex-shrink:0}
.chat-footer{padding:12px;border-top:1px solid #222b38;display:flex;gap:8px;flex-shrink:0}
#chatinput{flex:1;background:#0d1320;border:1px solid #222b38;border-radius:8px;color:var(--ink);padding:8px 12px;font-size:14px}
#chatinput::placeholder{color:var(--muted)}
.msg{padding:6px 10px;border-radius:8px;font-size:14px;max-width:min(90%,720px);overflow-wrap:anywhere;white-space:pre-wrap}
.msg.user{background:#1f2b3e;align-self:flex-end}
.msg.janus{background:var(--card);border:1px solid #222b38;align-self:flex-start}
.msg.error{background:#3a1416;border:1px solid var(--bad);color:#ffb4ad;align-self:flex-start}
.msg pre{overflow-x:auto}
.msg code{background:#0d1320;padding:1px 5px;border-radius:5px}

/* Cockpit — a closed-by-default drawer sliding in from the right. */
#cockpit{grid-row:2;position:fixed;top:var(--strip-h);right:0;bottom:0;width:min(420px,100vw);overflow-y:auto;padding:20px;background:var(--bg);border-left:1px solid #222b38;box-shadow:-8px 0 24px rgba(0,0,0,.35);transform:translateX(100%);transition:transform .2s ease;z-index:40}
#cockpit[data-open="true"]{transform:translateX(0)}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:14px}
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

.toast{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);max-width:90%;padding:10px 16px;border-radius:10px;font-size:13px;z-index:50;box-shadow:0 6px 24px rgba(0,0,0,.45)}
.toast-ok{background:#15301c;border:1px solid var(--ok);color:#b9f0c4}
.toast-bad{background:#3a1416;border:1px solid var(--bad);color:#ffb4ad}
.toast[hidden]{display:none}

@media(max-width:700px){
  #cockpit{top:var(--strip-h);left:0;right:0;bottom:0;width:auto}
  #conversation{max-width:100%}
}
`;
