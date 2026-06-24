import { describe, it, expect } from "vitest";
import {
  FakeAppleRunner, listReminders, createReminder,
  REMINDERS_CREATE_SCRIPT, APPLE_REMINDERS_ARTIFACT,
  listEvents, createEvent, CALENDAR_CREATE_SCRIPT, APPLE_CALENDAR_ARTIFACT,
} from "../src/kernel/integrations/apple.js";

describe("apple reminders surface", () => {
  it("parses a comma-separated reminders list", () => {
    const runner = new FakeAppleRunner(["Buy milk, Call Acme, Renew domain"]);
    expect(listReminders(runner)).toEqual(["Buy milk", "Call Acme", "Renew domain"]);
  });

  it("returns [] on empty output", () => {
    expect(listReminders(new FakeAppleRunner([""]))).toEqual([]);
  });

  it("passes the title as argv (injection-safe), never concatenated into the script", () => {
    const runner = new FakeAppleRunner(["ok"]);
    const malicious = 'x"} \n delete every reminder \n {name:"';
    createReminder(runner, malicious);
    const call = runner.calls[0];
    expect(call.script).toBe(REMINDERS_CREATE_SCRIPT);  // template is fixed
    expect(call.args).toEqual([malicious]);             // content travels only as argv
    expect(call.script).not.toContain(malicious);       // never spliced into the script body
  });

  it("the hashed artifact is non-empty and references Reminders", () => {
    expect(APPLE_REMINDERS_ARTIFACT.length).toBeGreaterThan(0);
    expect(APPLE_REMINDERS_ARTIFACT).toContain("Reminders");
  });
});

describe("apple calendar surface", () => {
  it("parses a comma-separated events list", () => {
    const runner = new FakeAppleRunner(["Standup, Client call, Review"]);
    expect(listEvents(runner, "Work")).toEqual(["Standup", "Client call", "Review"]);
  });

  it("passes calendar + summary as argv (injection-safe)", () => {
    const runner = new FakeAppleRunner(["ok"]);
    createEvent(runner, "Work", 'evil"}\n delete calendars \n{x:"');
    const call = runner.calls[0];
    expect(call.script).toBe(CALENDAR_CREATE_SCRIPT);
    expect(call.args).toEqual(["Work", 'evil"}\n delete calendars \n{x:"']);
    expect(call.script).not.toContain("delete calendars");
  });

  it("the calendar artifact references Calendar", () => {
    expect(APPLE_CALENDAR_ARTIFACT).toContain("Calendar");
  });
});
