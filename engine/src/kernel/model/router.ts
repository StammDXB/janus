import type { CompleteRequest, CompleteResult, LLMPort, TaskClass } from "./port.js";
import type { ModelPolicy } from "./policy.js";

export function makeRouter(adapters: { claude: LLMPort; local?: LLMPort }): LLMPort {
  return {
    async complete(req: CompleteRequest): Promise<CompleteResult> {
      if (req.caps?.privacyLocalOnly && adapters.local) {
        return adapters.local.complete(req);
      }
      return adapters.claude.complete(req);
    },
  };
}

export interface ModelAvailability {
  isUnavailable(model: string): boolean;
}

export function resolveModel(
  policy: ModelPolicy,
  task: TaskClass | undefined,
  opts: { envOverride?: string; availability?: ModelAvailability }
): { model: string; degradedFrom?: string } {
  const classPolicy = task ? policy.classes[task] : undefined;

  if (classPolicy?.pinned) {
    return { model: classPolicy.model };
  }

  const initial = opts.envOverride ?? classPolicy?.model ?? policy.default;

  if (!opts.availability) {
    return { model: initial };
  }

  let current = initial;
  const seen = new Set<string>();
  while (opts.availability.isUnavailable(current) && policy.degrade[current] && !seen.has(current)) {
    seen.add(current);
    current = policy.degrade[current];
  }

  return current === initial ? { model: current } : { model: current, degradedFrom: initial };
}

export interface PolicyRouterArgs {
  policy: ModelPolicy;
  inner: LLMPort;
  envOverride?: string;
  availability?: ModelAvailability;
  onDegrade?: (e: { task: TaskClass | undefined; from: string; to: string }) => void;
}

export function makePolicyRouter(args: PolicyRouterArgs): LLMPort {
  return {
    async complete(req: CompleteRequest): Promise<CompleteResult> {
      const resolved = resolveModel(args.policy, req.task, {
        envOverride: args.envOverride,
        availability: args.availability,
      });
      if (resolved.degradedFrom) {
        args.onDegrade?.({ task: req.task, from: resolved.degradedFrom, to: resolved.model });
      }
      return args.inner.complete({ ...req, model: resolved.model });
    },
  };
}
