import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getRequiredDashboardOrganizationId } from "./organization";

describe("getRequiredDashboardOrganizationId", () => {
  it.each([
    ["1", 1],
    ["42", 42],
  ])("accepts a valid positive integer %s", (raw, expected) => {
    expect(getRequiredDashboardOrganizationId({ DASHBOARD_ORGANIZATION_ID: raw })).toBe(expected);
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["whitespace", "   "],
    ["zero", "0"],
    ["negative", "-3"],
    ["decimal", "1.5"],
    ["text", "abc"],
    ["overflow", "999999999999999999999999"],
  ])("rejects %s configuration", (_label, raw) => {
    expect(() => getRequiredDashboardOrganizationId({ DASHBOARD_ORGANIZATION_ID: raw })).toThrow(
      "DASHBOARD_ORGANIZATION_ID must be configured as a positive integer.",
    );
  });

  it("reads from process.env by default", () => {
    const previous = process.env.DASHBOARD_ORGANIZATION_ID;
    try {
      process.env.DASHBOARD_ORGANIZATION_ID = "7";
      expect(getRequiredDashboardOrganizationId()).toBe(7);
    } finally {
      if (previous === undefined) {
        delete process.env.DASHBOARD_ORGANIZATION_ID;
      } else {
        process.env.DASHBOARD_ORGANIZATION_ID = previous;
      }
    }
  });
});

describe("explicit organization wiring (structural)", () => {
  it("queries.ts has no implicit org/source fallback", () => {
    const source = readFileSync("src/server/whatsapp/queries.ts", "utf8");
    expect(source).not.toContain("DEFAULT_ORG_ID");
    expect(source).not.toContain("DASHBOARD_SOURCE_ID");
    expect(source).not.toContain("|| 1");
    expect(source).toContain("getRequiredDashboardOrganizationId()");
  });

  it("whatsapp daemon validates the organization before starting", () => {
    const daemon = readFileSync("scripts/whatsapp-daemon.mjs", "utf8");
    expect(daemon).toContain("../src/server/whatsapp/organization.ts");
    expect(daemon).toContain("getRequiredDashboardOrganizationId()");
    expect(daemon).toContain("FATAL: invalid or missing DASHBOARD_ORGANIZATION_ID.");
    expect(daemon).toContain("process.exit(1)");
  });
});
