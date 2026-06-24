import { type Realm } from "../realm.js";
import { type Asker } from "./asker.js";
import { runOnboarding, type OnboardingAnswers, type OnboardingResult } from "./onboarding.js";
import { addGoal, GOAL_DOMAINS } from "../goals/goals.js";

type Installer = (name: string) => Promise<{ ok: boolean; reason?: string }>;

// ── Step 1 — Profile ─────────────────────────────────────────────────────────
async function collectProfile(asker: Asker): Promise<OnboardingAnswers> {
  const role = await asker.text("What is your role?");

  const styleChoice = await asker.choose("Communication style?", [
    "direct & concise",
    "warm & detailed",
    "coaching",
    "custom",
  ]);
  const communicationStyle =
    styleChoice === "custom"
      ? await asker.text("Describe your preferred communication style:")
      : styleChoice;

  const boundaries = await asker.text("Any boundaries for me to respect? (topics, tone, time)");
  const doneMeans = await asker.text('What does "done" mean to you?');
  const wellDoneMeans = await asker.text('What does "well done" mean to you?');
  const personaStyle = await asker.text(
    "Describe the style you want from me (optional, press Enter to skip):",
  );
  const personaRegister = await asker.choose("Preferred register?", [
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
async function collectGoals(
  dataRoot: string,
  realm: Realm,
  asker: Asker,
  now: string,
): Promise<number> {
  let goalsAdded = 0;
  for (const domain of GOAL_DOMAINS) {
    const g = await asker.text(`A ${domain} goal? (press Enter to skip)`);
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
  const skipLines = skipped.map((o) => `  ${o.name}: skipped — ${o.reason}`);

  return [
    `Onboarding complete for ${realm}`,
    `Profile written to: ${result.userPath}`,
    `Persona written to: ${result.personaPath}`,
    `Autonomy dial written to: ${result.dialPath}`,
    `Goals added: ${goalsAdded}`,
    `Integrations: ${installed.join(", ") || "none"}`,
    ...skipLines,
    "Autonomy dial is at SAFE DEFAULTS (raise later as trust grows)",
    "Next steps:",
    `  janus chat --realm ${realm}`,
    "  type /capabilities in chat",
    "  janus panel render",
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
