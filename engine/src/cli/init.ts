import { cpSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { seedRoot } from "../config/paths.js";
import { seedControlConfig } from "../kernel/control/config.js";
import { ensureControlHome, configPath } from "../kernel/control/paths.js";
import { seedVaultsConfig } from "../kernel/corpus/vaults.js";
import { seedModelPolicy } from "../kernel/model/policy.js";
import { seedPanelLayout } from "../kernel/panel/layout.js";
import { writeUserModel, userModelPath } from "../kernel/usermodel/model.js";

const REALM_DIRS = [
  "constitution",
  "foundation/business", "foundation/personal", "foundation/shared",
  "memory/business/core", "memory/business/recall", "memory/business/archival",
  "memory/personal/core", "memory/personal/recall", "memory/personal/archival",
  "memory/shared/core", "memory/shared/recall", "memory/shared/archival",
  "realms/business", "realms/personal",
  "control", "control/proposals",
  // Credentials live in the control home (~/.janus/control/credentials), created
  // on demand by control/credentials.ts — NOT under the agent-writable data root.
  "outbox/business", "outbox/personal",
  "integrations/business", "integrations/personal",
  "control/schedule",
  "skills/business", "skills/personal", "scratch",
];

// Label for created[]/skipped[] entries that now live outside dataRoot,
// under the control home (~/.janus/control by default, JANUS_CONTROL_HOME in tests).
function controlHomeLabel(absPath: string): string {
  return `~/${relative(homedir(), absPath)}`;
}

export function initData(dataRoot: string): { created: string[]; skipped: string[] } {
  const created: string[] = [];
  const skipped: string[] = [];

  for (const dir of REALM_DIRS) {
    const abs = join(dataRoot, dir);
    if (!existsSync(abs)) { mkdirSync(abs, { recursive: true }); created.push(dir + "/"); }
  }

  const seed = seedRoot();
  for (const name of ["constitution.md", "identity.md", "values.md", "operating-rules.md"]) {
    const dest = join(dataRoot, "constitution", name);
    if (existsSync(dest)) { skipped.push(relative(dataRoot, dest)); continue; }
    cpSync(join(seed, name), dest);
    created.push(relative(dataRoot, dest));
  }
  ensureControlHome();
  if (seedControlConfig()) created.push(controlHomeLabel(configPath()));
  else skipped.push(controlHomeLabel(configPath()));
  if (seedPanelLayout(dataRoot)) created.push("control/panel.layout.json");
  else skipped.push("control/panel.layout.json");
  if (seedVaultsConfig(dataRoot)) created.push("control/vaults.json");
  else skipped.push("control/vaults.json");
  if (seedModelPolicy(dataRoot)) created.push("control/model-policy.json");
  else skipped.push("control/model-policy.json");

  // Seed empty USER-MODEL.md in both execution realms (idempotent)
  const seedNow = "1970-01-01T00:00:00.000Z";
  for (const realm of ["business", "personal"] as const) {
    const umPath = userModelPath(dataRoot, realm);
    if (!existsSync(umPath)) {
      writeUserModel(dataRoot, realm, { realm, updatedAt: "", entries: [] }, seedNow);
      created.push(relative(dataRoot, umPath));
    } else {
      skipped.push(relative(dataRoot, umPath));
    }
  }

  return { created, skipped };
}
