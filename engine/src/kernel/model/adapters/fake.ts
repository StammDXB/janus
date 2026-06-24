import type { CompleteRequest, CompleteResult, LLMPort } from "../port.js";

export class FakeAdapter implements LLMPort {
  constructor(private reply: string, private modelName = "fake") {}

  async complete(_req: CompleteRequest): Promise<CompleteResult> {
    return { text: this.reply, model: this.modelName };
  }
}
