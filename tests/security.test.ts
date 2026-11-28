import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("reduced product capabilities", () => {
  it("does not ship or expose the former autonomous browser agent", async () => {
    const [content, server, ui] = await Promise.all([
      readFile(new URL("../apps/extension/src/content.ts", import.meta.url), "utf8"),
      readFile(new URL("../apps/server/src/index.ts", import.meta.url), "utf8"),
      readFile(new URL("../apps/extension/src/main.tsx", import.meta.url), "utf8"),
    ]);
    expect(content).not.toContain("CAMPUS_COPILOT_TOOL");
    expect(content).not.toMatch(/\.click\s*\(/);
    expect(content).not.toMatch(/\.submit\s*\(/);
    expect(content).not.toContain("fill_field");
    expect(server).not.toContain("/api/agent/run");
    expect(ui).not.toContain("/api/agent/");
    expect(ui).not.toContain("confirmation_request");
  });
});
