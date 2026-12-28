import { beforeEach, describe, expect, it, vi } from "vitest";

const { verifyPassword, query, isRateLimited, recordLoginAttempt, createDevelopmentSessionToken } = vi.hoisted(() => ({
  verifyPassword: vi.fn(),
  query: vi.fn(),
  isRateLimited: vi.fn(),
  recordLoginAttempt: vi.fn(),
  createDevelopmentSessionToken: vi.fn(),
}));

vi.mock("@/server/auth/passwords", () => ({ verifyPassword }));
vi.mock("@/server/db/client", () => ({ query }));
vi.mock("@/server/auth/rate-limit", () => ({ isRateLimited, recordLoginAttempt }));
vi.mock("@/server/auth/context", async () => {
  const actual = await vi.importActual<typeof import("@/server/auth/context")>("@/server/auth/context");
  return { ...actual, createDevelopmentSessionToken };
});

import { POST } from "./route";

const DUMMY_PASSWORD_HASH = "scrypt$kioskero-login-timing$xaqlwzduUcknGZ2EofecFN0qocXftgNVxHSnHiIIC8yB8gUM7h5FZEhmLTXjWjgOhorQOEHQA4FDZOzxlCXW-g";

const loginRequest = (email: string) =>
  new Request("https://app.test/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "cualquiera" }),
  });

describe("POST /api/auth/login — timing uniforme", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isRateLimited.mockResolvedValue(false);
    recordLoginAttempt.mockResolvedValue(false);
    verifyPassword.mockResolvedValue(false);
  });

  it("verifies a dummy hash when the email does not exist (same 401 body)", async () => {
    query.mockResolvedValue({ rows: [] });
    const response = await POST(loginRequest("nadie@test.local"));
    expect(verifyPassword).toHaveBeenCalledTimes(1);
    expect(verifyPassword).toHaveBeenCalledWith("cualquiera", DUMMY_PASSWORD_HASH);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "INVALID_CREDENTIALS" });
    expect(recordLoginAttempt).toHaveBeenCalled();
  });

  it("verifies the real hash for an existing user and returns the identical 401", async () => {
    query.mockResolvedValue({ rows: [{ id: "7", organization_id: 1, password_hash: "scrypt$salt$real" }] });
    const response = await POST(loginRequest("existe@test.local"));
    expect(verifyPassword).toHaveBeenCalledTimes(1);
    expect(verifyPassword).toHaveBeenCalledWith("cualquiera", "scrypt$salt$real");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "INVALID_CREDENTIALS" });
  });

  it("returns 429 before querying users when the persisted limiter says the IP is blocked", async () => {
    isRateLimited.mockResolvedValue(true);

    const response = await POST(loginRequest("bloqueado@test.local"));

    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: "TOO_MANY_ATTEMPTS" });
    expect(query).not.toHaveBeenCalled();
    expect(verifyPassword).not.toHaveBeenCalled();
    expect(recordLoginAttempt).not.toHaveBeenCalled();
  });

  it("uses the transactional insert result as the final decision for concurrent attempts", async () => {
    query.mockResolvedValue({ rows: [] });
    recordLoginAttempt.mockResolvedValue(true);

    const response = await POST(loginRequest("carrera@test.local"));

    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: "TOO_MANY_ATTEMPTS" });
    expect(recordLoginAttempt).toHaveBeenCalled();
  });
});
