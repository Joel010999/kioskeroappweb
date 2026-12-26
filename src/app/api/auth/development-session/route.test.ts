import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { query } = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock("@/server/db/client", () => ({ query }));

import { GET } from "./route";

function request(url: string, host?: string) {
  return new Request(url, host ? { headers: { host } } : undefined);
}

describe("GET /api/auth/development-session", () => {
  beforeEach(() => {
    query.mockReset();
    query.mockResolvedValue({ rows: [{ id: "7", organization_id: 1 }] });
    vi.stubEnv("AUTH_SESSION_SECRET", "test-secret");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns 404 in production even with the flag and localhost", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_DEVELOPMENT_SESSION", "true");

    const response = await GET(request("http://localhost:3000/api/auth/development-session?user=PV1", "localhost:3000"));

    expect(response.status).toBe(404);
  });

  it("returns 404 for a non-local host", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ALLOW_DEVELOPMENT_SESSION", "true");

    const response = await GET(request("http://example.com/api/auth/development-session?user=PV1", "example.com"));

    expect(response.status).toBe(404);
  });

  it("returns 404 without the flag", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const response = await GET(request("http://localhost:3000/api/auth/development-session?user=PV1", "localhost:3000"));

    expect(response.status).toBe(404);
  });

  it("returns 404 in the default test environment", async () => {
    vi.stubEnv("ALLOW_DEVELOPMENT_SESSION", "true");

    const response = await GET(request("http://localhost:3000/api/auth/development-session?user=PV1", "localhost:3000"));

    expect(response.status).toBe(404);
  });

  it.each(["localhost:3000", "127.0.0.1:3000", "[::1]:3000"])("redirects and sets the session cookie for host %s", async (host) => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ALLOW_DEVELOPMENT_SESSION", "true");

    const response = await GET(request(`http://${host}/api/auth/development-session?user=PV1`, host));

    expect(response.status).not.toBe(404);
    expect([302, 307]).toContain(response.status);
    expect(response.headers.get("location")).toContain("/dashboard");
    expect(response.headers.get("set-cookie")).toContain("quiosquero_session=");
  });
});
