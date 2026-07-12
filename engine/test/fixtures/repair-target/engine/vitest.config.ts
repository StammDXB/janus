// Minimal, self-contained vitest config for the repair-target fixture.
// Deliberately NOT the real janus engine/vitest.config.ts (no coverage
// thresholds, no setupFiles) — this is a tiny standalone project, not janus
// itself. verify.ts's --root override always points at whichever tree
// (pristine HEAD copy or live candidate worktree) is being checked.
export default {
  test: {
    include: ["test/**/*.test.ts"],
  },
};
