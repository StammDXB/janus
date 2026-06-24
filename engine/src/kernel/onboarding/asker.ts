import * as readline from "node:readline";

export interface Asker {
  text(prompt: string): Promise<string>;
  choose(prompt: string, options: string[]): Promise<string>;
  confirm(prompt: string): Promise<boolean>;
}

/**
 * Pure function. Trim input.
 * If it's a 1-based integer in range → return that option.
 * Else if it case-insensitively equals one of the options → return that option.
 * Else return null.
 */
export function parseChoice(input: string, options: string[]): string | null {
  const trimmed = input.trim();
  const num = Number(trimmed);
  if (Number.isInteger(num) && num >= 1 && num <= options.length) {
    return options[num - 1]!;
  }
  const lower = trimmed.toLowerCase();
  const match = options.find((o) => o.toLowerCase() === lower);
  return match ?? null;
}

/**
 * Live readline-based Asker using process.stdin/stdout.
 * Creates a new readline interface per read to avoid stdin hang after the last question.
 */
export function makeReadlineAsker(): Asker {
  function readLine(prompt: string): Promise<string> {
    return new Promise((resolve) => {
      const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
        terminal: process.stdin.isTTY,
      });
      // EOF/Ctrl-D: readline emits "close" WITHOUT calling the question callback.
      // Register here so the Promise resolves to "" instead of hanging forever.
      rl.once("close", () => resolve(""));
      rl.question(prompt, (answer) => {
        rl.close();
        resolve(answer.trim());
      });
    });
  }

  async function text(prompt: string): Promise<string> {
    return readLine(prompt);
  }

  async function choose(prompt: string, options: string[]): Promise<string> {
    const numbered = options.map((o, i) => `${i + 1}. ${o}`).join("\n");
    const fullPrompt = `${prompt}\n${numbered}\n> `;
    for (let attempt = 0; attempt < 3; attempt++) {
      const answer = await readLine(fullPrompt);
      const result = parseChoice(answer, options);
      if (result !== null) {
        return result;
      }
    }
    throw new Error(`invalid choice after 3 attempts: ${options.join("|")}`);
  }

  async function confirm(prompt: string): Promise<boolean> {
    const answer = await readLine(`${prompt} [y/N] `);
    const lower = answer.toLowerCase();
    return lower === "y" || lower === "yes";
  }

  return { text, choose, confirm };
}

/**
 * Scripted Asker that pops canned answers from a local copy of the provided array.
 * Does NOT mutate the passed array.
 */
export function makeScriptedAsker(answers: string[]): Asker {
  const queue = [...answers];
  let index = 0;

  function pop(): string {
    if (index >= queue.length) {
      throw new Error("makeScriptedAsker: no more answers");
    }
    return queue[index++]!;
  }

  async function text(_prompt: string): Promise<string> {
    return pop();
  }

  async function choose(_prompt: string, options: string[]): Promise<string> {
    const a = pop();
    if (options.includes(a)) {
      return a;
    }
    const result = parseChoice(a, options);
    if (result !== null) {
      return result;
    }
    throw new Error(
      `scripted answer '${a}' is not a valid choice for options: ${options.join("|")}`,
    );
  }

  async function confirm(_prompt: string): Promise<boolean> {
    const a = pop().trim().toLowerCase();
    return a === "y" || a === "yes";
  }

  return { text, choose, confirm };
}
