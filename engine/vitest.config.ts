import { defineConfig, configDefaults, type Plugin } from "vitest/config";
import { createRequire } from "node:module";

// node:sqlite is experimental and absent from Node's builtinModules list,
// so Vite doesn't know it's a built-in and fails to resolve it.
// This plugin intercepts the import at the 'load' phase and returns a
// synthetic ESM re-export via createRequire, which CAN load node:sqlite.
const nodeSqlitePlugin: Plugin = {
  name: "vite-plugin-node-sqlite",
  enforce: "pre",
  resolveId(id: string) {
    if (id === "node:sqlite" || id === "sqlite") {
      return "\0virtual:node-sqlite";
    }
    return null;
  },
  load(id: string) {
    if (id === "\0virtual:node-sqlite") {
      // Load node:sqlite at plugin-load time (runs in the main Vite process, not the
      // worker, so createRequire works fine here) and emit a self-contained CJS-style
      // ESM shim whose exported bindings the test worker can import.
      const req = createRequire(import.meta.url);
      const mod = req("node:sqlite") as Record<string, unknown>;
      const exportLines = Object.keys(mod)
        .filter((k) => k !== "default")
        .map((k) => `export const ${k} = __mod__[${JSON.stringify(k)}];`)
        .join("\n");
      // Use createRequire inside the emitted module so the worker can call it at runtime.
      return [
        `import { createRequire as __cr__ } from "node:module";`,
        `const __mod__ = __cr__(import.meta.url)("node:sqlite");`,
        exportLines,
      ].join("\n");
    }
    return null;
  },
};

export default defineConfig({
  plugins: [nodeSqlitePlugin],
  test: {
    setupFiles: ["./test/setup.ts"],
    coverage: {
      // Preserve vitest defaults, then additionally exclude pure-type/interface-only
      // files that emit no JS and would falsely report 0% coverage.
      exclude: [
        ...(configDefaults.coverage.exclude ?? []),
        "src/kernel/eval/types.ts",
        "src/kernel/model/port.ts",
      ],
      thresholds: {
        // Global (not per-file) — gates the aggregate, not individual files.
        statements: 80,
        lines: 80,
        branches: 80,
        functions: 80,
      },
    },
  },
});
