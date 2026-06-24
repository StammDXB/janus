import type { CompleteRequest, CompleteResult, LLMPort } from "./port.js";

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
