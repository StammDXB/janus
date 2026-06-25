// Zero-dependency ANSI theme for the CLI first-run experience.
// Pure: makeTheme(enabled) returns string-wrappers that either colorize or pass
// through unchanged. colorEnabled() isolates the env/TTY detection so the rest
// stays testable. Honors the NO_COLOR standard (https://no-color.org) and
// FORCE_COLOR; falls back to "color only on a TTY" so piped output stays clean.

const C = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  cyan: "\x1b[36m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  magenta: "\x1b[35m",
  gray: "\x1b[90m",
} as const;

export interface Theme {
  enabled: boolean;
  /** Questions Janus asks (bold cyan). */
  prompt(s: string): string;
  /** What the user told Janus, echoed back (green) — visually distinct from prompts. */
  answer(s: string): string;
  /** Section heading (bold). */
  heading(s: string): string;
  /** Positive confirmation (green). */
  success(s: string): string;
  /** Caution / safe-default note (yellow). */
  warn(s: string): string;
  /** Secondary / muted text (gray). */
  dim(s: string): string;
  /** Brand accent (bold magenta). */
  brand(s: string): string;
  /** The ASCII wordmark + tagline. */
  banner(): string;
}

const WORDMARK = [
  "     ██  █████  ███    ██ ██    ██ ███████",
  "     ██ ██   ██ ████   ██ ██    ██ ██     ",
  "     ██ ███████ ██ ██  ██ ██    ██ ███████",
  "██   ██ ██   ██ ██  ██ ██ ██    ██      ██",
  " █████  ██   ██ ██   ████  ██████  ███████",
];

export function makeTheme(enabled: boolean): Theme {
  const wrap = (open: string, s: string): string => (enabled ? `${open}${s}${C.reset}` : s);
  const banner = (): string => {
    const art = WORDMARK.map((line) => wrap(`${C.bold}${C.cyan}`, line)).join("\n");
    const tagline = wrap(C.dim, "  Your own AI. On your machine. Under your rules.");
    return `\n${art}\n\n${tagline}\n`;
  };
  return {
    enabled,
    prompt: (s) => wrap(`${C.bold}${C.cyan}`, s),
    answer: (s) => wrap(C.green, s),
    heading: (s) => wrap(C.bold, s),
    success: (s) => wrap(C.green, s),
    warn: (s) => wrap(C.yellow, s),
    dim: (s) => wrap(C.gray, s),
    brand: (s) => wrap(`${C.bold}${C.magenta}`, s),
    banner,
  };
}

/** Decide whether to emit color. NO_COLOR wins; then FORCE_COLOR; else TTY-only. */
export function colorEnabled(env: Record<string, string | undefined>, isTTY: boolean): boolean {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== "") return false;
  if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== "") return true;
  return isTTY;
}

/** Theme built from the live process environment + stdout TTY state. */
export function defaultTheme(): Theme {
  return makeTheme(colorEnabled(process.env, Boolean(process.stdout.isTTY)));
}
