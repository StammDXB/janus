import { type Realm } from "../realm.js";
import { appendLedger } from "../control/ledger.js";
import { type UserAnswers, writeUserProfile, writePersona } from "./profile.js";
import { writeDial } from "./dial.js";

export { writeDial };

export interface OnboardingAnswers extends UserAnswers {
  personaStyle: string;
  personaRegister: string;
}

export interface OnboardingResult {
  userPath: string;
  personaPath: string;
  dialPath: string;
}

export function runOnboarding(args: {
  dataRoot: string;
  realm: Realm;
  answers: OnboardingAnswers;
  now: string;
}): OnboardingResult {
  const { dataRoot, realm, answers, now } = args;
  const userPath = writeUserProfile(dataRoot, realm, answers, now);
  const personaPath = writePersona(
    dataRoot,
    realm,
    { style: answers.personaStyle, register: answers.personaRegister },
    now,
  );
  const dp = writeDial(dataRoot, now);
  appendLedger(
    dataRoot,
    { type: "onboarding", detail: `realm ${realm} onboarded (constitution-first)`, autonomyLevel: "AUTO" },
    now,
  );
  return { userPath, personaPath, dialPath: dp };
}
