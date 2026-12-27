import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/image", () => ({ default: () => null }));

import { safeReturnTo } from "./login-form";

const source = readFileSync(join(__dirname, "login-form.tsx"), "utf8");

describe("safeReturnTo", () => {
  it("accepts local paths", () => { expect(safeReturnTo("/orders")).toBe("/orders"); expect(safeReturnTo("/dashboard?x=1")).toBe("/dashboard?x=1"); });
  it("rejects external and scheme-relative URLs with a /dashboard default", () => { expect(safeReturnTo("https://evil.example")).toBe("/dashboard"); expect(safeReturnTo("//evil.example")).toBe("/dashboard"); expect(safeReturnTo("evil.example")).toBe("/dashboard"); });
  it("defaults to /dashboard on null or empty", () => { expect(safeReturnTo(null)).toBe("/dashboard"); expect(safeReturnTo("")).toBe("/dashboard"); });
});

describe("login form resilience (QA-033)", () => {
  it("wraps the login fetch in try/catch/finally that always releases loading", () => {
    expect(source).toContain("try {");
    expect(source).toContain("} catch {");
    expect(source).toContain("} finally {");
    expect(source).toMatch(/finally\s*\{\s*setLoading\(false\)/);
    expect(source).toContain("safeReturnTo(new URLSearchParams(window.location.search).get(\"returnTo\"))");
    expect(source).toContain("router.replace(");
  });
});
