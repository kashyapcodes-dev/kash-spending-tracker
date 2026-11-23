import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MCP_TOOL_NAMES, mcpVersion } from "./index";

describe("@kash/mcp", () => {
  it("exports a version", () => expect(mcpVersion).toMatch(/^\d+\.\d+\.\d+$/));

  it("M7-MCP-4 offers no tool that approves or rejects a proposal", () => {
    expect(MCP_TOOL_NAMES.filter(n => /approve|reject|decide/.test(n))).toEqual(
      [],
    );
    const src = readFileSync(join(__dirname, "server.ts"), "utf8");
    expect(src).not.toMatch(/approveProposal|rejectProposal/);
  });

  it("M7-MCP-6 depends on neither packages/db nor packages/core", () => {
    const pkg = JSON.parse(
      readFileSync(join(__dirname, "../package.json"), "utf8"),
    ) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(deps.filter(d => d === "@kash/db" || d === "@kash/core")).toEqual(
      [],
    );
    for (const f of readdirSync(__dirname).filter(f => f.endsWith(".ts"))) {
      const src = readFileSync(join(__dirname, f), "utf8");
      if (f.endsWith(".test.ts")) continue;
      expect(src, f).not.toMatch(/@kash\/(db|core)/);
    }
  });
});
