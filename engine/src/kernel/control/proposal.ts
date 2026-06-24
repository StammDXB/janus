// engine/src/kernel/control/proposal.ts
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Realm } from "../realm.js";
import { worktreeDiff } from "./worktree.js";

export interface Proposal {
  id: string;
  intent: string;
  realm: Realm;
  affectedFiles: string[];
  diff: string;
  evalCaseId: string | null; // the eval-case the change authored; null => gate will reject a durable merge
  createdAt: string;
  capabilityId?: string;   // for skill promotions, e.g. "skill:standup-brief"
  branch?: string;         // the worktree branch holding the change
  worktreePath?: string;   // absolute path to the BC0 worktree (for apply re-verify)
  disposition?: string;    // recorded gate disposition at propose time
}

export function proposalsDir(dataRoot: string): string {
  return join(dataRoot, "control", "proposals");
}

const PROPOSAL_ID_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;

export function proposalPath(dataRoot: string, id: string): string {
  if (!PROPOSAL_ID_RE.test(id)) throw new Error(`invalid proposal id: ${id}`);
  return join(proposalsDir(dataRoot), `${id}.json`);
}

export function writeProposal(dataRoot: string, p: Proposal): string {
  const path = proposalPath(dataRoot, p.id);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(p, null, 2) + "\n");
  return path;
}

export function readProposal(dataRoot: string, id: string): Proposal {
  return JSON.parse(readFileSync(proposalPath(dataRoot, id), "utf8")) as Proposal;
}

export function listProposals(dataRoot: string): string[] {
  const dir = proposalsDir(dataRoot);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort();
}

export function proposeFromWorktree(args: {
  dataRoot: string;
  worktreePath: string;
  id: string;
  intent: string;
  realm: Realm;
  evalCaseId: string | null;
  now: string;
}): Proposal {
  const { diff, affectedFiles } = worktreeDiff(args.worktreePath);
  const proposal: Proposal = {
    id: args.id,
    intent: args.intent,
    realm: args.realm,
    affectedFiles,
    diff,
    evalCaseId: args.evalCaseId,
    createdAt: args.now,
  };
  writeProposal(args.dataRoot, proposal);
  return proposal;
}
