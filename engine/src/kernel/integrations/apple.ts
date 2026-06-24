import { execFileSync } from "node:child_process";

// Injectable seam over `osascript`. Dynamic values travel as positional argv to an
// `on run argv` handler — they are NEVER string-concatenated into the script source,
// so user/content text cannot inject AppleScript. Mirrors the KeychainPort pattern.
export interface AppleRunner {
  run(script: string, args: string[]): string;
}

export class RealAppleRunner implements AppleRunner {
  run(script: string, args: string[]): string {
    return execFileSync("osascript", ["-e", script, ...args], { encoding: "utf8" }).trim();
  }
}

export class FakeAppleRunner implements AppleRunner {
  public calls: { script: string; args: string[] }[] = [];
  constructor(private readonly responses: string[] = []) {}
  run(script: string, args: string[]): string {
    this.calls = [...this.calls, { script, args }]; // immutable append
    return this.responses[this.calls.length - 1] ?? "";
  }
}

// ── Reminders surface ────────────────────────────────────────────────────────

export const REMINDERS_LIST_SCRIPT =
  'tell application "Reminders" to return name of every reminder whose completed is false';

export const REMINDERS_CREATE_SCRIPT = [
  "on run argv",
  '  tell application "Reminders" to make new reminder with properties {name:(item 1 of argv)}',
  '  return "ok"',
  "end run",
].join("\n");

export function listReminders(runner: AppleRunner): string[] {
  const out = runner.run(REMINDERS_LIST_SCRIPT, []);
  if (!out) return [];
  return out.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
}

export function createReminder(runner: AppleRunner, title: string): string {
  return runner.run(REMINDERS_CREATE_SCRIPT, [title]);
}

// The exact bytes the registry pins by SHA-256 for the reminders surface.
export const APPLE_REMINDERS_ARTIFACT = `${REMINDERS_LIST_SCRIPT}\n${REMINDERS_CREATE_SCRIPT}`;

// ── Calendar surface ────────────────────────────────────────────────────────

export const CALENDAR_LIST_SCRIPT = [
  "on run argv",
  '  tell application "Calendar" to return summary of every event of calendar (item 1 of argv)',
  "end run",
].join("\n");

export const CALENDAR_CREATE_SCRIPT = [
  "on run argv",
  '  tell application "Calendar" to tell calendar (item 1 of argv)',
  "    make new event with properties {summary:(item 2 of argv), start date:(current date), end date:(current date)}",
  "  end tell",
  '  return "ok"',
  "end run",
].join("\n");

export function listEvents(runner: AppleRunner, calendar: string): string[] {
  const out = runner.run(CALENDAR_LIST_SCRIPT, [calendar]);
  if (!out) return [];
  return out.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
}

export function createEvent(runner: AppleRunner, calendar: string, summary: string): string {
  return runner.run(CALENDAR_CREATE_SCRIPT, [calendar, summary]);
}

export const APPLE_CALENDAR_ARTIFACT = `${CALENDAR_LIST_SCRIPT}\n${CALENDAR_CREATE_SCRIPT}`;
