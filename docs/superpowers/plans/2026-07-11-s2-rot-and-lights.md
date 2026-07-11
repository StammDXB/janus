# Janus Wave Plan — Ratchet Repair, Chat Persistence, Real Metering, Memory Write, Panel Truth

All paths relative to `/Users/lucasstamm/janus/engine/` unless noted. Branch `feat/janus-alive`. Suite currently verified green by me: 145 files / 754 tests, 16.2s (3 consecutive full runs today, all green). Vitest, tests live in `test/*.test.ts`, kernel in `src/kernel/`. Every task: write the failing test, run it, paste the real red, implement, run green, commit.

Facts I verified against the live code that the implementer must NOT re-derive:
- `saveBaseline` (src/kernel/eval/baseline.ts:18-27) raw-overwrites `merged[r.id] = r.score`. Callers: `src/cli/janus.ts:366` (`--update-baseline`, fires regardless of verdict), `src/kernel/panel/promote.ts:134`, `src/kernel/skills/promote.ts:155` (both filter to passing results only, so the ratchet change is safe for them: new ids record as-is, existing ids can only rise).
- `test/eval-baseline.test.ts:30-35` currently ASSERTS the downgrade (`a: 0.9` after `a: 1`). T1 must flip that expectation — this is correcting a wrong spec, not deleting coverage.
- The SDK (`node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts`) confirms: `Options.tools?: string[]` with "`[]` (empty array) - Disable all built-in tools" (line ~1343); `allowedTools` is the auto-approval knob (line 1287). `SDKResultSuccess` carries `total_cost_usd: number`, `usage: NonNullableUsage` (snake_case BetaUsage keys: `input_tokens`, `output_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`), and `modelUsage: Record<string, ModelUsage>` where `ModelUsage` has camelCase `inputTokens/outputTokens/costUSD/...`.
- `gatherPanelData` (src/kernel/panel/data.ts:35) runs the ENTIRE deterministic eval suite on every `GET /` and `GET /api/state` — the live daemon re-runs it every 4s poll (`setInterval(refreshState, 4000)` in render-live.ts:339). This is the T9 primary suspect AND a real production defect.
- `renderLivePanel` renders layout-driven cards server-side once, then the embedded client script's `buildCockpitHtml(d)` (render-live.ts:134/237) replaces them with a second, HARDCODED card list on every refresh — including two card types (`Autonomy dial`, `Flight Deck`) that exist ONLY in the rogue client copy, not in the server renderer or catalog. T7 must port those two into the server renderer or Lucas loses them.
- The installed plist (`~/Library/LaunchAgents/com.janus.panel.plist`) points at `/Users/lucasstamm/.nvm/versions/node/v22.22.0/bin/node` because `panel install` (janus.ts, `renderPanelDaemonPlist({ execPath: process.execPath, ... })`) bakes in `process.execPath`.

---

## T1 — Ratchet repair: recorded floors only rise (SHIPS FIRST AND ALONE)

**Goal:** `saveBaseline` max-merges; `--update-baseline` writes only on a passing verdict; `rebaseBaseline` is the sole owner-only lowering path.

**Failing tests first** — new file `test/eval-ratchet.test.ts`:
```ts
// 1. FAILS today: saveBaseline raw-overwrites, so loadBaseline(path).a === 0.7
saveBaseline(path, [res("a", 0.9)]);
saveBaseline(path, [res("a", 0.7)]);
expect(loadBaseline(path).a).toBe(0.9);        // floor holds
// 2. FAILS today: rebaseBaseline is not exported (module has no export)
const out = rebaseBaseline(path, "a", 0.6, { operator: "lucas", reason: "case rubric changed", now: "2026-07-11T00:00:00Z" });
expect(out).toEqual({ previous: 0.9, next: 0.6 });
expect(loadBaseline(path).a).toBe(0.6);
// 3. rebase with empty reason throws
expect(() => rebaseBaseline(path, "a", 0.5, { operator: "lucas", reason: "", now })).toThrow();
```
And in `test/eval-cli.test.ts`, add (FAILS today because janus.ts:364-367 saves even on FAIL):
```ts
it("--update-baseline does NOT write on a failing verdict", async () => {
  const baseline = join(dir, "baseline.json");
  writeFileSync(baseline, JSON.stringify({ "some-committed-case-id": 2 }) + "\n"); // impossible floor -> guaranteed regression -> verdict FAIL
  await buildProgram().parseAsync(["node", "janus", "eval", "--update-baseline", "--baseline", baseline]);
  expect(loadBaseline(baseline)).toEqual({ "some-committed-case-id": 2 }); // untouched
}, 60_000);
```
(Pick a real case id from `engine/eval/baseline.json` for `some-committed-case-id`.) Also UPDATE `test/eval-baseline.test.ts:34` to `expect(loadBaseline(path)).toEqual({ a: 1, live: 1 })` with a comment "ratchet: floors only rise".

**Files:** edit `src/kernel/eval/baseline.ts`, `src/cli/janus.ts` (eval command ~line 364; new `eval rebase` subcommand); create `test/eval-ratchet.test.ts`.

**Interfaces:**
```ts
// baseline.ts
export function saveBaseline(path: string, results: EvalResult[]): void;
// body change: merged[r.id] = Math.max(loadBaseline(path)[r.id] ?? -Infinity, r.score);
export interface RebaseEvent { operator: string; reason: string; now: string }
export function rebaseBaseline(path: string, id: string, score: number, event: RebaseEvent): { previous: number | undefined; next: number };
// throws Error if event.reason.trim()==="" or id not present in the baseline
```
CLI: `if (opts.updateBaseline) { if (verdict.pass) { saveBaseline(...); } else { console.log("baseline NOT updated: verdict FAIL — fix the regression or use `janus eval rebase` (operator-only)"); } }`. New command `janus eval rebase <id> <score>` with `--reason <text>` (required), `--baseline <path>`, `--data <path>`; appends ledger entry `{ type: "baseline-rebase", detail: \`${id}: ${previous} -> ${next}\`, autonomyLevel: "OPERATOR", payload: { id, previous, next, reason } }`.

**Commit:** `fix(eval): baseline ratchet — floors only rise; --update-baseline gated on pass; owner-only rebase`

**Done:** `npm test` from repo root → `Tests  757 passed` (754 + ~3 net new; exact count printed). Then `npm run janus -- eval` → `VERDICT: PASS`, exit 0.

---

## T2 — Chat survives refresh AND daemon restart; new-chat; reopen (Lucas's top friction)

**Design decisions (final):**
- **Storage:** JSONL, one file per thread at `data/chat/threads/<realm>/<threadId>.jsonl`. One JSON object per line: `{ "role": "user"|"assistant", "content": string, "ts": string }`. No meta line — id/created derive from the filename.
- **Thread id:** `t-YYYYMMDD-HHMMSS-xxxx` (from the injected `now` + 4 hex chars of `randomBytes(2)`). Validated at the single path chokepoint by `THREAD_ID_RE = /^t-\d{8}-\d{6}-[0-9a-f]{4}$/` — any id failing the regex throws before any path is built (path-traversal law; fail closed).
- **Active pointer:** `data/chat/threads/<realm>/active.json` = `{ "threadId": "t-..." }`.
- **Retention:** keep the newest 50 thread files per realm; `pruneThreads` runs inside `createThread`. Hydration into the in-memory `ChatSession` is capped at the last 40 messages (20 turns) so the daemon's per-request prompt cannot grow unbounded; the JSONL file keeps the full thread.
- **API surface:** `GET /api/chat` → `{ threadId: string|null, messages: [...] }` (active thread; `null`/`[]` before first message). `POST /api/chat` (existing) → now ALSO appends both turns to the active thread (creating one if none) and returns `{ reply, threadId }`. `POST /api/chat/new` → `{ threadId }` (clears session history, new file, updates pointer). `GET /api/chat/threads` → `{ threads: [{ id, created, preview, count }] }` newest-first (preview = first user message, 80 chars). `POST /api/chat/open` body `{ id }` → `{ threadId, messages }` (validates id, hydrates session with last 40 messages, sets pointer). Deliberate deviation from the suggested `GET /api/chat/:id`: reopening mutates daemon state, so it is a POST. Zero new deps.

**Failing test first** — new file `test/panel-chat-persistence.test.ts`:
```ts
// FAILS today with status 404: server-core.ts:82 has no GET /api/chat route
const chatApi = makePanelChat(dataRoot, "business", new FakeAdapter("pong"));
const h1 = await startPanelServer({ dataRoot, realm: "business", port: 0, token, chat: chatApi.send, chatApi, action: fakeAction, now: () => "2026-07-11T00:00:00Z" });
await postJson(`${base1}/api/chat?token=${token}`, { message: "ping" });
const r1 = await fetchJson(`${base1}/api/chat?token=${token}`);
expect(r1.status).toBe(200);
expect((r1.body as any).messages.map((m: any) => m.content)).toEqual(["ping", "pong"]);
await h1.close();
// daemon restart: brand-new controller + server, SAME dataRoot
const h2 = await startPanelServer({ ..., chatApi: makePanelChat(dataRoot, "business", new FakeAdapter("pong")) });
const r2 = await fetchJson(`${base2}/api/chat?token=${token}`);
expect((r2.body as any).messages.length).toBe(2);   // survived restart
```
Plus unit tests in `test/chat-store.test.ts`: append/read round-trip; `listThreads` ordering; `pruneThreads` keeps 50; invalid thread id (`"../evil"`, `"t-x"`) throws; hydration cap of 40.

**Files:** create `src/kernel/chat-store.ts`, `test/chat-store.test.ts`, `test/panel-chat-persistence.test.ts`; edit `src/kernel/chat.ts`, `src/kernel/panel/chat-binding.ts`, `src/kernel/panel/server-core.ts`, `src/kernel/panel/server.ts`, `src/kernel/panel/render-live.ts`, `src/cli/janus.ts` (panel serve wiring ~line 1100), `test/panel-chat-binding.test.ts` (adapt to controller shape).

**Interfaces:**
```ts
// chat-store.ts (pure fs functions, `now` always injected)
export interface ThreadMessage { role: "user" | "assistant"; content: string; ts: string }
export interface ThreadSummary { id: string; created: string; preview: string; count: number }
export function threadPath(dataRoot: string, realm: Realm, threadId: string): string; // regex-validates threadId, throws on mismatch — THE chokepoint
export function createThread(dataRoot: string, realm: Realm, now: string): string;    // returns id, writes pointer, prunes to 50
export function appendTurn(dataRoot: string, realm: Realm, threadId: string, msg: ThreadMessage): void;
export function readThread(dataRoot: string, realm: Realm, threadId: string): ThreadMessage[];
export function listThreads(dataRoot: string, realm: Realm): ThreadSummary[];
export function activeThreadId(dataRoot: string, realm: Realm): string | null;
export function setActiveThread(dataRoot: string, realm: Realm, threadId: string): void;

// chat.ts — ChatSessionArgs gains two optional fields (backward compatible):
export interface ChatSessionArgs {
  dataRoot: string; realm: Realm; llm: LLMPort;
  initialHistory?: Message[];                                                  // hydration
  onTurn?: (t: { user: string; assistant: string; now: string }) => Promise<void>; // consumed by T3
}
// send() awaits this.onTurn?.(...) AFTER updating history, BEFORE returning.

// chat-binding.ts
export interface PanelChatApi {
  send(msg: string, now: string): Promise<{ reply: string; model: string; threadId: string }>;
  getActive(): { threadId: string | null; messages: ThreadMessage[] };
  newThread(now: string): { threadId: string };
  openThread(id: string): { threadId: string; messages: ThreadMessage[] };  // rebuilds ChatSession with initialHistory (last 40)
  listThreads(): ThreadSummary[];
}
export function makePanelChat(dataRoot: string, realm: Realm, llm: LLMPort): PanelChatApi;

// server-core.ts — PanelServerCtx gains `chatApi?: PanelChatApi` (optional: existing ctx literals in tests stay valid; routes return NOT_FOUND when absent). New routes exactly as in the API surface above.
```
**Frontend (render-live.ts):** on load, `fetch("/api/chat?token=...")` and render messages into `#chatlog`; add to `.chat-header` a `<button id="new-chat-btn">New chat</button>` and `<select id="thread-picker">` populated from `/api/chat/threads`; picker change posts `/api/chat/open` and re-renders the log. Everything through `textContent` (no innerHTML for message bodies — XSS law).

**Commit:** `feat(panel): chat threads persist to JSONL — survive refresh and daemon restart, new-chat + reopen`

**Done:** `npm test` green (count printed, only up). Then rebuild + restart the live daemon (`npm run build && launchctl kickstart -k gui/$(id -u)/com.janus.panel`), open the panel, send a message, hit browser refresh → the message is still there.

---

## T3 — Janus gets a mouth: `memory.remember` tool + per-turn episodic write

**Design decisions (final):**
- `memory.remember` wraps the already-gated `rememberMemory()` (secret-strip floor in gate.ts:55, importance scorer, dedup). Provenance is `"agent"` — model-initiated writes go through the importance gate, they do NOT get the user-asserted bypass. Scorer: `new LlmScorer(ctx.llm)`; fail loud when `ctx.llm` is absent, exactly like `memory.reflect` (handlers.ts:363).
- Per-turn episodic write hooks into `ChatSessionArgs.onTurn` from T2 — ONE hook point, so CLI chat (janus.ts:342 constructs ChatSession) and panel binding both wire the same helper; no double-write is possible because the episodic write is the mechanical turn log (mtype `"episodic"`, tag `"chat-turn"`, `StubScorer(5)` so no extra model call per turn, secret gate still applies) while `memory.remember` stores judged semantic facts — different mtype, different body, and dedup covers retries. Nightly reflect finally has episodic input to distill.
- The binding wraps its `onTurn` implementation in try/catch: on failure it appends ledger `{ type: "memory-write-failed", detail: msg, autonomyLevel: "AUTO" }` and lets the reply through — a memory failure must never eat a chat reply, and it must never be silent.

**Failing tests first** — extend `test/tools-handlers.test.ts` (or new `test/tools-remember.test.ts`):
```ts
// FAILS today: V1_TOOLS has no "memory.remember" — find() returns undefined
const tool = V1_TOOLS.find((t) => t.name === "memory.remember")!;
expect(tool.autonomy).toBe("local-mutation");
const r = await tool.handler({ body: "Lucas prefers espresso" }, { dataRoot, realm: "business", now, llm: new FakeAdapter("8") });
expect(r.ok).toBe(true);
expect((r as any).data.written).toBe(true);
// no llm -> loud failure
const r2 = await tool.handler({ body: "x" }, { dataRoot, realm: "business", now });
expect(r2.ok).toBe(false);
```
New `test/memory-episode.test.ts`: `recordEpisodicTurn` writes an episodic record (assert file exists under `memory/business/recall/`, frontmatter `mtype: episodic`), and a turn containing `sk-abcdefgh12345678` is refused (gate floor). New assertion in `test/chat.test.ts`: `ChatSession` with an `onTurn` spy → after `send()`, spy called once with `{ user, assistant, now }` (FAILS today: `onTurn` not in `ChatSessionArgs`, TS compile error is the red).

**Files:** create `src/kernel/memory/episode.ts`, tests above; edit `src/kernel/tools/handlers.ts` (new tool + register in `V1_TOOLS`), `src/kernel/panel/chat-binding.ts` + `src/cli/janus.ts` chat command (wire `onTurn`).

**Interfaces:**
```ts
// memory/episode.ts
export async function recordEpisodicTurn(args: { dataRoot: string; realm: Realm; user: string; assistant: string; now: string }): Promise<RememberResult>;
// body: `Chat turn — user: ${user.slice(0,400)} | janus: ${assistant.slice(0,400)}`, mtype "episodic", provenance "agent", tags ["chat-turn"], scorer new StubScorer(5)

// memory.remember tool validate contract:
// args { body: string (required, non-empty, <=2000 chars), mtype?: "episodic"|"semantic"|"procedural" (default "semantic"), tags?: string[] (default []) }
```

**Commit:** `feat(memory): memory.remember tool + episodic chat-turn writes — Janus can finally form memories`

**Done:** `npm test` green. Then in the live panel chat: "Remember that my dogs are named X and Y", confirm reply, then `ls /Users/lucasstamm/janus/data/memory/business/archival/ | tail` shows the new record, and a chat turn file appears under `recall/`.

---

## T4 — Shared memories become reachable

**Failing test first** — extend `test/memory-index.test.ts`:
```ts
// FAILS today: SEARCH_SQL (index-db.ts:44) filters WHERE realm = ?, so hits.length === 0
writeMemoryFile(dataRoot, { ...rec, realm: "shared", body: "the shared wifi password location" });
reindexMemory(dataRoot);
const hits = searchIndex(dataRoot, "business", "wifi", 5);
expect(hits.some((h) => h.realm === "shared")).toBe(true);
// realm wall still holds: personal never leaks into business
const leak = searchIndex(dataRoot, "business", "<personal-only-term>", 5);
expect(leak.every((h) => h.realm !== "personal")).toBe(true);
```
**File:** `src/kernel/memory/index-db.ts:44-45` only:
```ts
const SEARCH_SQL =
  "SELECT *, bm25(mem) AS bm25 FROM mem WHERE (realm = ? OR realm = 'shared') AND mem MATCH ? ORDER BY bm25 LIMIT ?";
```
Side effect (accept, correct): `rememberMemory` dedup and `retrieveMemory` now also see shared-scope rows — that is the intended semantics of shared.

**Commit:** `fix(memory): shared-realm memories are searchable from both realms`

**Done:** `npm test` green.

---

## T5 — Adapter: stop advertising tools it will deny

**Failing test first** — extend `test/claude-adapter.test.ts`:
```ts
// FAILS today: buildQueryOptions is not exported (compile red)
import { buildQueryOptions } from "../src/kernel/model/adapters/claude.js";
const opts = buildQueryOptions("claude-opus-4-8");
expect(opts.tools).toEqual([]);              // removes tools from the model's context (SDK Options.tools)
expect("allowedTools" in opts).toBe(false);  // the auto-approval knob is the WRONG knob — gone
expect(opts.maxTurns).toBe(2);               // no advertised tools => no denied-tool-call waste to absorb
expect(opts.settingSources).toEqual([]);
```
**Files:** edit `src/kernel/model/adapters/claude.ts` only. Extract:
```ts
export function buildQueryOptions(model: string): { model: string; tools: []; settingSources: []; maxTurns: number } {
  return { model, tools: [], settingSources: [], maxTurns: 2 };
}
```
`complete()` spreads `{ ...(systemPrompt ? { systemPrompt } : {}), ...buildQueryOptions(this.model) }`. Do NOT touch the default model at claude.ts:7 (`claude-opus-4-8`) — the security auditor needs it; routing is a later wave.

**Commit:** `fix(model): tools:[] not allowedTools:[] — stop burning turns on denied tool calls; maxTurns 8 -> 2`

**Done:** `npm test` green. Live check: send one panel chat message, then `tail -2 /Users/lucasstamm/janus/data/control/ledger.jsonl` — reply arrives in a single round.

---

## T6 — Real usage and cost metering (depends on T5's adapter refactor, same file)

**Design decisions (final):**
- `CompleteResult` widening (src/kernel/model/port.ts) — optional fields, so all ~40 call sites and `FakeAdapter` compile untouched:
```ts
export interface TokenUsage {
  inputTokens: number; outputTokens: number;
  cacheReadInputTokens: number; cacheCreationInputTokens: number;
}
export interface CompleteResult {
  text: string; model: string;
  usage?: TokenUsage;   // real SDK usage when available
  costUSD?: number;     // real billed cost when available
}
```
- Adapter: on the `result`/`success` message, map `message.usage` (snake_case) → `TokenUsage` (camelCase, `?? 0` each field) and `message.total_cost_usd` → `costUSD`.
- `governed-port.ts` metering: `const tokens = res.usage ? res.usage.inputTokens + res.usage.outputTokens : estimateTokens(promptText, res.text);` — chars/4 survives ONLY as the fallback. Ledger payload gains `costUSD: res.costUSD ?? 0` and `metered: res.usage ? "real" : "estimated"`; detail becomes `` `${res.model} (${tokens} tokens, ${metered})` ``.
- `budget.ts`: `DailySpend` gains `costUSD: number`; `loadDailySpend` defaults missing/invalid `costUSD` to 0 (same fail-safe NaN logic as budget.ts:45); `recordSpend(dataRoot, day, tokens, costUSD)` — update its 1 call site. `checkBudget` unchanged (caps stay call/token based this wave).
- Panel: `PanelData.budget` gains `costUSD: number`; killswitch-independent; budget card adds muted line `$<costUSD.toFixed(4)> today (real)`. CLI `janus budget` prints it too.

**Failing tests first** — extend `test/control-governed-port.test.ts`:
```ts
// FAILS today: TokenUsage not exported / recordSpend ignores usage — ledger tokens use chars/4
const inner: LLMPort = { complete: async () => ({ text: "hi", model: "m", usage: { inputTokens: 1000, outputTokens: 500, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 }, costUSD: 0.0123 }) };
await makeGovernedPort({ inner, dataRoot, config, clock, jobId: "t" }).complete(req);
expect(loadDailySpend(dataRoot, day).tokens).toBe(1500);          // real, not ceil(len/4)
expect(loadDailySpend(dataRoot, day).costUSD).toBeCloseTo(0.0123);
// fallback: inner without usage -> estimateTokens path still works
```
And in `test/control-budget.test.ts`: old spend file `{"calls":3,"tokens":9}` loads as `costUSD: 0` (backward compat).

**Files:** edit `src/kernel/model/port.ts`, `src/kernel/model/adapters/claude.ts`, `src/kernel/control/budget.ts`, `src/kernel/control/governed-port.ts`, `src/kernel/panel/data.ts`, `src/kernel/panel/render-live.ts` (budget card), `src/cli/janus.ts` (budget command).

**Commit:** `feat(control): meter real SDK usage + cost — chars/4 demoted to fallback; panel shows real spend`

**Done:** `npm test` green. Live: one panel chat message, then `npm run janus -- budget` shows a non-zero `$` figure and the ledger entry says `(N tokens, real)`.

---

## T7 — The panel renders the governed layout file, and only it

**Design decision (final):** kill the duplicated client-side `buildCockpitHtml` entirely. Single renderer = the server one that already takes the layout. New route `GET /api/cockpit` returns `{ html }` built by `layout.panels.map(renderCockpitNode)` (layout read fresh from `data/control/panel.layout.json` per request, falling back to `DEFAULT_LAYOUT` exactly like `GET /` does at server-core.ts:56-62). Client `refreshState()` fetches `/api/cockpit` + `/api/state` is no longer needed for cards — replace the innerHTML build with the server HTML. All escaping stays at the server sink (`escapeHtml`). Port the two client-only cards into the server renderer so nothing Lucas sees today disappears: add `renderDial` and `renderAnticipation` functions (translate render-live.ts:163-223 client code to server TS, escaping via `escapeHtml`), register catalog entries `autonomy-dial` and `anticipation-flight-deck` in `src/kernel/panel/catalog.ts`, append both to `DEFAULT_LAYOUT` in layout.ts. `PanelData` already carries `dial` and `anticipation`.

**Failing tests first** — extend `test/panel-server-core.test.ts`:
```ts
// FAILS today with 404: no /api/cockpit route
writeFileSync(layoutPath(dataRoot), JSON.stringify({ version: 1, title: "X", panels: [{ type: "killswitch-state", title: "My Custom Killswitch Title" }] }));
const res = await handlePanelRequest({ method: "GET", path: "/api/cockpit", query: { token }, }, ctx);
expect(res.status).toBe(200);
const html = (JSON.parse(res.body) as { html: string }).html;
expect(html).toContain("My Custom Killswitch Title");
expect(html).not.toContain("Proposal inbox");        // layout omits it -> it is gone
```
And in `test/panel-render-live.test.ts`:
```ts
expect(renderLivePanel(layout, data, token)).not.toContain("function buildCockpitHtml"); // FAILS today (line 134)
```
Plus render tests for the two new node types (dial rows, flight-deck readiness).

**Files:** edit `src/kernel/panel/render-live.ts` (delete client builder ~lines 134-226; `refreshState` fetches `/api/cockpit`; add `renderDial`/`renderAnticipation`; extend `renderCockpitNode` switch), `src/kernel/panel/server-core.ts` (new route), `src/kernel/panel/catalog.ts`, `src/kernel/panel/layout.ts` (DEFAULT_LAYOUT + the two entries).

**Commit:** `fix(panel): one renderer, layout-driven — delete the hardcoded client card list; /api/cockpit serves governed layout`

**Done:** `npm test` green. Live deploy note: the operator-signed `data/control/panel.layout.json` predates the two new card types — refresh it through the EXISTING gated path: `npm run janus -- panel propose --layout <new-layout.json>` then approve from the panel, or (operator-authorized) delete the file and let `seedPanelLayout` re-seed. Verify in browser: rename a card title in the layout file, reload, the title changes.

---

## T8 — The killswitch card gets its button (depends on T7)

**Design:** the control sits on the thing it controls. `renderKillswitch` (render-live.ts:18-23) renders, in addition to the state: when ACTIVE → `<button data-action="pause" data-confirm="Pause Janus? No model calls will run until you resume.">Pause</button>`; when PAUSED → `<button data-action="resume" data-confirm="Resume Janus?">Resume</button>`. The existing `#cockpit` click delegate (render-live.ts:255) already POSTs any `data-action` to `/api/action` and `pause`/`resume` are in `KNOWN_ACTIONS` (actions.ts:22) — add one guard in the delegate: `var c = btn.getAttribute("data-confirm"); if (c && !window.confirm(c)) return;`. Because T7 made `/api/cockpit` the single renderer, the button now actually appears on refresh, which is the bug Lucas hit.

**Failing test first** — extend `test/panel-render-live.test.ts`:
```ts
// FAILS today: renderKillswitch emits only the state string (render-live.ts:18-23)
const active = renderLivePanel(layout, { ...data, killswitch: { paused: false, reason: "" } }, token);
expect(active).toContain('data-action="pause"');
const paused = renderLivePanel(layout, { ...data, killswitch: { paused: true, reason: "op" } }, token);
expect(paused).toContain('data-action="resume"');
expect(paused).toContain("data-confirm");
```
**Files:** edit `src/kernel/panel/render-live.ts` only (renderKillswitch + delegate). Keep the bottom `.operator-actions` row for reflect/reindex; remove its now-duplicate pause/resume buttons.

**Commit:** `feat(panel): killswitch card gets its own Pause/Resume button with confirm`

**Done:** `npm test` green. Live: open the panel, the Killswitch card shows a Pause button; click, confirm, card flips to PAUSED with Resume.

---

## T9 — Kill the flake at its root

**Diagnosis first — this is mandatory, in this order, paste real output:**
1. Reproduce: `cd /Users/lucasstamm/janus/engine && for i in $(seq 1 10); do npm test 2>&1 | grep -E "✗|FAIL|Tests "; done` — ideally while something CPU-heavy runs, since the reported flake shows under load. Capture WHICH test fails.
2. My evidence and primary hypothesis (from today's runs — 3 full + 5 targeted runs were green, so the flake is load-dependent): the suite packs 32.07s of test CPU + 24.3s of collection into a 16.2s wall via parallel workers — heavy contention. `gatherPanelData` (panel/data.ts:35) runs the FULL deterministic eval suite inside every panel request; standalone that suite costs ~300ms (`eval-cases-deterministic` measured 304ms, `cli-panel` render 366ms). Every panel test that awaits a `GET /` or `/api/state` pays that, and under worker contention a ~1.3s test only needs ~4x slowdown to breach vitest's 5s default timeout — an intermittent single failure that a clean rerun hides. This is simultaneously a production defect: the live daemon re-runs the whole eval suite every 4 seconds forever (`setInterval(refreshState, 4000)`).
3. If step 1 implicates a DIFFERENT test, follow the evidence, find that root cause, and fix it instead — do not bump timeouts, do not skip.

**Root-cause fix (for the primary hypothesis):** memoize the coverage block in `src/kernel/panel/data.ts` at module level, keyed by `statSync(defaultBaselinePath()).mtimeMs` — recompute only when the baseline file changes (the only input that changes at runtime; eval cases are compiled code). Export `resetCoverageCache()` for tests.

**Failing test first** — new `test/panel-data-coverage-cache.test.ts`:
```ts
// FAILS today: runEvalSuite runs on every call -> spy count 2
vi.mock("../src/kernel/eval/runner.js", { spy: true });
import * as runner from "../src/kernel/eval/runner.js";
resetCoverageCache();
await gatherPanelData(dataRoot, now, "business");
await gatherPanelData(dataRoot, now, "business");
expect(vi.mocked(runner.runEvalSuite)).toHaveBeenCalledTimes(1);
```
**Files:** edit `src/kernel/panel/data.ts`; create the test file.

**Commit:** `fix(panel): cache eval coverage by baseline mtime — daemon stops re-running the suite every 4s; de-flakes panel tests`

**Done:** `for i in $(seq 1 10); do npm test 2>&1 | grep "Tests "; done` → ten consecutive `passed` lines, pasted.

---

## T10 — Un-pin the launchd plist from nvm

**Design:** the plist executes a stable wrapper via `/bin/sh`; node is resolved at fire time, not install time. `panel install` writes `<dataRoot>/control/panel.launcher.sh` (mode 0755):
```sh
#!/bin/sh
# Janus panel launcher — resolves node at exec time so a Node upgrade never leaves launchd thrash-respawning a ghost.
NODE="$(ls -d "$HOME/.nvm/versions/node"/*/bin/node 2>/dev/null | sort -V | tail -1)"
[ -x "$NODE" ] || NODE="$(command -v node)"
[ -x "$NODE" ] || NODE=/opt/homebrew/bin/node
[ -x "$NODE" ] || NODE=/usr/local/bin/node
[ -x "$NODE" ] || { echo "janus panel launcher: no node found" >&2; exit 1; }
exec "$NODE" "<cliPath>" panel serve --port <port> --data "<dataRoot>"
```
`renderPanelDaemonPlist` signature changes to `{ launcherPath: string; dataRoot: string }`; `ProgramArguments` = `["/bin/sh", launcherPath]`. Log paths unchanged.

**Failing tests first** — extend `test/control-launchd.test.ts` / `test/panel-daemon-plist.test.ts`:
```ts
// FAILS today: renderPanelLauncherScript not exported (compile red)
const sh = renderPanelLauncherScript({ cliPath: "/repo/engine/dist/cli/janus.js", dataRoot: "/d", port: 7777 });
expect(sh).toContain('sort -V | tail -1');
expect(sh).toContain('exec "$NODE"');
// FAILS today: plist embeds process.execPath (an .nvm path on this machine)
const plist = renderPanelDaemonPlist({ launcherPath: "/d/control/panel.launcher.sh", dataRoot: "/d" });
expect(plist).toContain("<string>/bin/sh</string>");
expect(plist).not.toContain(".nvm");
```
Update the existing `panel-daemon-plist.test.ts` expectations to the new ProgramArguments (label assertion `com.janus.panel` unchanged).

**Files:** edit `src/kernel/control/launchd.ts` (add `renderPanelLauncherScript`, change `renderPanelDaemonPlist`), `src/cli/janus.ts` panel install (write launcher with `writeFileSync(p, sh, { mode: 0o755 })`, pass `launcherPath`).

**Commit:** `fix(control): launchd panel daemon resolves node at fire time — no more nvm-pinned plist`

**Done:** `npm test` green; then `npm run build && npm run janus -- panel uninstall && npm run janus -- panel install`, paste `plutil -p ~/Library/LaunchAgents/com.janus.panel.plist | grep -A3 ProgramArguments` showing `/bin/sh` + launcher, and `curl -s -o /dev/null -w "%{http_code}" "$(cat /Users/lucasstamm/janus/data/control/panel.url)"` → `200`.

---

## Sequencing summary (load-bearing)

| # | Task | Why here |
|---|------|----------|
| T1 | Ratchet repair | Every later baseline write depends on it. Ships alone. |
| T2 | Chat persistence | Lucas's top friction; introduces `onTurn` consumed by T3 and `PanelChatApi` consumed by the panel. |
| T3 | memory.remember + episodic turns | Consumes T2's `onTurn`; unblocks nightly reflect. |
| T4 | Shared-realm search | One line; retrieval improvements land with the memory work T3 just made real. |
| T5 | Adapter tools:[] | Independent; refactors claude.ts that T6 edits next. |
| T6 | Real metering | Builds on T5's adapter seam; widens CompleteResult consumed by governed-port and panel. |
| T7 | Layout renderer | Panel single-renderer; prerequisite for T8's button appearing on refresh. |
| T8 | Killswitch button | Renders through T7's server renderer. |
| T9 | Flake root cause | Needs the fullest suite to stress; fixes a production defect in the same stroke. |
| T10 | Plist | Deploy-surface only; last so the final reinstall picks up all built changes. |

Out of scope, do not touch: realm-wall removal, `~/.janus/control` relocation, AgentPort, panel rebuild, model routing, the default model in claude.ts:7, the L0 constitution.
