// Planted bug: subtract adds instead of subtracting. Chosen so the two
// "happy path" regression tests below (calc.test.ts) pass DESPITE the bug —
// both call subtract with a zero operand, where a+b and a-b coincide — so
// the bug is genuinely hidden until a real red-proof test targets it.
export function subtract(a: number, b: number): number {
  return a + b;
}

export function double(a: number): number {
  return a * 2;
}
