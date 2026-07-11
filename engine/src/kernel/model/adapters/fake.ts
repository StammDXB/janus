import type { CompleteRequest, CompleteResult, LLMPort } from "../port.js";

export class FakeAdapter implements LLMPort {
  // Test-support capture: the last request this fake received, so tests can
  // assert what the policy router resolved onto req.model / req.task without
  // a real network-facing adapter.
  lastRequest?: CompleteRequest;

  constructor(private reply: string, private modelName = "fake") {}

  async complete(req: CompleteRequest): Promise<CompleteResult> {
    this.lastRequest = { ...req };
    return { text: this.reply, model: this.modelName };
  }
}
