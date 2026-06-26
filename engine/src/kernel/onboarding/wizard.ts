import { type Realm } from "../realm.js";
import { type Asker } from "./asker.js";
import { runOnboarding, type OnboardingAnswers, type OnboardingResult } from "./onboarding.js";
import { addGoal, GOAL_DOMAINS } from "../goals/goals.js";

type Installer = (name: string) => Promise<{ ok: boolean; reason?: string }>;

// ── Step 1 — Profile ─────────────────────────────────────────────────────────
async function collectProfile(asker: Asker): Promise<OnboardingAnswers> {
  const role = await asker.text("What's your role or line of work? (so I can tailor how I help)");

  const styleChoice = await asker.choose("How should I talk to you by default?", [
    "direct & concise",
    "warm & detailed",
    "coaching",
    "custom",
  ]);
  const communicationStyle =
    styleChoice === "custom"
      ? await asker.text("Describe how you'd like me to talk to you:")
      : styleChoice;

  const boundaries = await asker.text(
    "Anything I should avoid or be careful with? (topics, tone, hours)",
  );
  const doneMeans = await asker.text(
    `When I finish a task, what makes it "done"? e.g. "tests pass"`,
  );
  const wellDoneMeans = await asker.text(
    `And what would make it well done, not just finished? (optional)`,
  );
  const personaStyle = await asker.text(
    `Any personality you want me to have? e.g. "no fluff, all signal"`,
  );
  const personaRegister = await asker.choose("Last thing: how should I show up for you?", [
    "advisor",
    "operator",
    "confidant",
  ]);

  return {
    role,
    goals: "(see GOALS.md)",
    communicationStyle,
    boundaries,
    doneMeans,
    wellDoneMeans,
    personaStyle,
    personaRegister,
  };
}

// ── Step 2 — Goals ───────────────────────────────────────────────────────────
// Readable labels for the raw domain keys (which stay the stored value). The
// keys themselves ("economical", "personal-projects") read badly in a question;
// these phrasings make each prompt a natural sentence.
const GOAL_DOMAIN_LABELS: Record<string, string> = {
  economical: "money and finances",
  emotional: "your wellbeing",
  professional: "work and career",
  "personal-projects": "personal projects",
  social: "relationships and social life",
};

async function collectGoals(
  dataRoot: string,
  realm: Realm,
  asker: Asker,
  now: string,
): Promise<number> {
  let goalsAdded = 0;
  for (const domain of GOAL_DOMAINS) {
    const label = GOAL_DOMAIN_LABELS[domain] ?? domain;
    const g = await asker.text(`Any goals around ${label}? (Enter to skip)`);
    if (g.trim()) {
      addGoal(dataRoot, realm, domain, g.trim(), now);
      goalsAdded++;
    }
  }
  return goalsAdded;
}

// ── Step 3 — Integrations ────────────────────────────────────────────────────
type IntegrationOutcome =
  | { name: string; status: "installed" }
  | { name: string; status: "skipped"; reason: string };

async function collectIntegrations(
  asker: Asker,
  installer: Installer | undefined,
): Promise<IntegrationOutcome[]> {
  const outcomes: IntegrationOutcome[] = [];

  const SURFACES = ["apple-reminders", "apple-calendar"] as const;
  const PROMPTS: Record<string, string> = {
    "apple-reminders": "Set up Apple Reminders integration?",
    "apple-calendar": "Set up Apple Calendar integration?",
  };

  for (const name of SURFACES) {
    if (await asker.confirm(PROMPTS[name]!)) {
      if (installer) {
        const r = await installer(name);
        if (r.ok) {
          outcomes.push({ name, status: "installed" });
        } else {
          outcomes.push({ name, status: "skipped", reason: r.reason ?? "install refused" });
        }
      } else {
        outcomes.push({ name, status: "installed" });
      }
    }
  }

  return outcomes;
}

// ── Step 4 — Summary ─────────────────────────────────────────────────────────
function buildSummary(
  realm: Realm,
  result: OnboardingResult,
  goalsAdded: number,
  outcomes: IntegrationOutcome[],
): string {
  const installed = outcomes.filter((o) => o.status === "installed").map((o) => o.name);
  const skipped = outcomes.filter((o): o is Extract<IntegrationOutcome, { status: "skipped" }> => o.status === "skipped");
  const skipLines = skipped.map((o) => `  ${o.name}: skipped (${o.reason})`);

  return [
    `🎉 Onboarding complete for ${realm}. Here is what I saved:`,
    `  Profile      ${result.userPath}`,
    `  Persona      ${result.personaPath}`,
    `  Autonomy     ${result.dialPath}`,
    `  Goals added  ${goalsAdded}`,
    `  Integrations ${installed.join(", ") || "none"}`,
    ...skipLines,
    "",
    "🛡️  Routine self-improvement (skills, memory, reflection) runs automatically. The actions that can cost you or leak (sending, spending, deleting, crossing realms, changing my constitution) always wait for your sign-off.",
    "",
    "Next steps:",
    `  janus chat --realm ${realm}      talk to me`,
    "  /capabilities                    (in chat) see everything I can do",
    "  janus panel serve                open my live control panel",
  ].join("\n");
}

// ── Orchestrator ─────────────────────────────────────────────────────────────
export async function runWizard(args: {
  dataRoot: string;
  realm: Realm;
  asker: Asker;
  now: string;
  installer?: Installer;
}): Promise<{
  result: OnboardingResult;
  goalsAdded: number;
  integrations: string[];
  summary: string;
}> {
  const answers = await collectProfile(args.asker);
  const goalsAdded = await collectGoals(args.dataRoot, args.realm, args.asker, args.now);
  const outcomes = await collectIntegrations(args.asker, args.installer);

  const result = runOnboarding({
    dataRoot: args.dataRoot,
    realm: args.realm,
    answers,
    now: args.now,
  });

  const summary = buildSummary(args.realm, result, goalsAdded, outcomes);
  const integrations = outcomes.filter((o) => o.status === "installed").map((o) => o.name);

  return { result, goalsAdded, integrations, summary };
}
