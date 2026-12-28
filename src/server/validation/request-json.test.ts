import { describe, expect, it, vi } from "vitest";

const { getAuthorizedScope, getSourceForBranch, upsertBranchBaseStock } = vi.hoisted(() => ({
  getAuthorizedScope: vi.fn(),
  getSourceForBranch: vi.fn(),
  upsertBranchBaseStock: vi.fn(),
}));
vi.mock("@/server/auth/scope", () => ({ getAuthorizedScope }));
vi.mock("@/server/auth/sources", () => ({ getSourceForBranch }));
vi.mock("@/server/auth/rate-limit", () => ({
  isRateLimited: vi.fn().mockResolvedValue(false),
  recordLoginAttempt: vi.fn().mockResolvedValue(false),
}));
vi.mock("@/server/base-stock/repository", async () => {
  const actual = await vi.importActual<typeof import("@/server/base-stock/repository")>(
    "@/server/base-stock/repository",
  );
  return { ...actual, upsertBranchBaseStock };
});

import { parseJsonObject, RequestValidationError } from "./request";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { PUT as baseStockPut } from "@/app/api/base-stock/route";

const jsonRequest = (body: string) =>
  new Request("https://app.test/api/x", { method: "POST", headers: { "Content-Type": "application/json" }, body });

describe("parseJsonObject", () => {
  it("returns a plain object body", async () => {
    await expect(parseJsonObject(jsonRequest('{"a":1}'))).resolves.toEqual({ a: 1 });
  });
  it.each(["not json", "null", "[1,2]", '"str"', "5", ""])(
    "rejects %s with RequestValidationError",
    async (body) => {
      await expect(parseJsonObject(jsonRequest(body))).rejects.toBeInstanceOf(RequestValidationError);
      await expect(parseJsonObject(jsonRequest(body))).rejects.toThrow("Request body must be a JSON object.");
    },
  );
});

describe("route handlers reject non-object JSON with 400", () => {
  it.each(["not json", "null", "[]"])("POST /api/auth/login body=%s -> 400", async (body) => {
    const response = await loginPost(new Request("https://app.test/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Request body must be a JSON object." });
  });

  it.each(["{broken", "null", "[]"])("PUT /api/base-stock body=%s -> 400", async (body) => {
    const response = await baseStockPut(new Request("https://app.test/api/base-stock", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body,
    }));
    expect(response.status).toBe(400);
  });
});
