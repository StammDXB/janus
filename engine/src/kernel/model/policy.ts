// engine/src/kernel/model/policy.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TaskClass } from "./port.js";

export interface ClassPolicy {
  model: string;
  pinned?: boolean;
}

export interface ModelPolicy {
  default: string;
  classes: Record<TaskClass, ClassPolicy>;
  degrade: Record<string, string>;
}

export const DEFAULT_MODEL_POLICY: ModelPolicy = {
  default: "claude-sonnet-5",
  classes: {
    chat: { model: "claude-sonnet-5" },
    task: { model: "claude-sonnet-5" },
    score: { model: "claude-haiku-4-5" },
    consolidate: { model: "claude-sonnet-5" },
    predict: { model: "claude-opus-4-8" },
    prepare: { model: "claude-sonnet-5" },
    curate: { model: "claude-sonnet-5" },
    feedback: { model: "claude-sonnet-5" },
    judge: { model: "claude-opus-4-8" },
    audit: { model: "claude-opus-4-8", pinned: true },
  },
  degrade: {
    "claude-opus-4-8": "claude-sonnet-5",
    "claude-sonnet-5": "claude-haiku-4-5",
  },
};

function cloneModelPolicy(policy: ModelPolicy): ModelPolicy {
  return {
    default: policy.default,
    classes: Object.fromEntries(
      Object.entries(policy.classes).map(([taskClass, classPolicy]) => [
        taskClass,
        { ...classPolicy },
      ])
    ) as Record<TaskClass, ClassPolicy>,
    degrade: { ...policy.degrade },
  };
}

export function modelPolicyPath(dataRoot: string): string {
  return join(dataRoot, "control", "model-policy.json");
}

export function loadModelPolicy(dataRoot: string): ModelPolicy {
  const p = modelPolicyPath(dataRoot);
  const defaults = cloneModelPolicy(DEFAULT_MODEL_POLICY);
  if (!existsSync(p)) return defaults;

  const raw = JSON.parse(readFileSync(p, "utf8")) as Partial<ModelPolicy>;
  const mergedClasses = Object.fromEntries(
    Object.entries(defaults.classes).map(([taskClass, classPolicy]) => [
      taskClass,
      { ...classPolicy, ...(raw.classes?.[taskClass as TaskClass] ?? {}) },
    ])
  ) as Record<TaskClass, ClassPolicy>;

  return {
    default: raw.default ?? defaults.default,
    classes: mergedClasses,
    degrade: { ...defaults.degrade, ...(raw.degrade ?? {}) },
  };
}

export function seedModelPolicy(dataRoot: string): boolean {
  const p = modelPolicyPath(dataRoot);
  if (existsSync(p)) return false;
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(DEFAULT_MODEL_POLICY, null, 2) + "\n");
  return true;
}

export function assertJudgeWorkerSeparation(policy: ModelPolicy): void {
  const judgeModel = policy.classes.judge.model;
  if (judgeModel === policy.classes.chat.model || judgeModel === policy.classes.task.model) {
    throw new Error(
      `assertJudgeWorkerSeparation: judge model (${judgeModel}) must differ from chat/task worker model`
    );
  }
}
