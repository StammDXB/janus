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
 * Minimal presentation contract the live asker needs. Defined here (not imported
 * from the CLI) to keep the kernel free of a cli/ dependency; the real cli Theme
 * satisfies it structurally. A plain (no-op) theme is the default.
 */
export interface AskerTheme {
  enabled: boolean;
  prompt(s: string): string;
  answer(s: string): string;
  dim(s: string): string;
}

const PLAIN_THEME: AskerTheme = {
  enabled: false,
  prompt: (s) => s,
  answer: (s) => s,
  dim: (s) => s,
};

/**
 * Live readline-based Asker using process.stdin/stdout.
 * Creates a new readline interface per read to avoid stdin hang after the last question.
 * Colors the question (prompt) and echoes the captured answer in a distinct color,
 * so questions and answers read differently. Echo is suppressed when color is off
 * (piped/non-TTY) to keep machine-readable output clean.
 */
export function makeReadlineAsker(theme: AskerTheme = PLAIN_THEME): Asker {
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

  function echo(value: string): void {
    if (!theme.enabled) return;
    const line = value.trim() ? theme.answer(`  ↳ ${value}`) : theme.dim("  ↳ (skipped)");
    process.stdout.write(`${line}\n`);
  }

  async function text(prompt: string): Promise<string> {
    const answer = await readLine(`${theme.prompt(prompt)}${theme.dim(" › ")}`);
    echo(answer);
    return answer;
  }

  async function choose(prompt: string, options: string[]): Promise<string> {
    const numbered = options.map((o, i) => `${theme.dim(`  ${i + 1}.`)} ${o}`).join("\n");
    const fullPrompt = `${theme.prompt(prompt)}\n${numbered}\n${theme.dim("› ")}`;
    for (let attempt = 0; attempt < 3; attempt++) {
      const answer = await readLine(fullPrompt);
      const result = parseChoice(answer, options);
      if (result !== null) {
        echo(result);
        return result;
      }
    }
    throw new Error(`invalid choice after 3 attempts: ${options.join("|")}`);
  }

  async function confirm(prompt: string): Promise<boolean> {
    const answer = await readLine(`${theme.prompt(prompt)}${theme.dim(" [y/N] ")}`);
    const lower = answer.toLowerCase();
    const yes = lower === "y" || lower === "yes";
    echo(yes ? "yes" : "no");
    return yes;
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
