import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "./proxy";

describe("navigation proxy", () => {
  it.each([
    "/dashboard",
    "/replenishment",
    "/replenishment/review",
    "/base-stock",
    "/orders",
    "/orders/warehouse",
    "/supply-rules",
    "/workspaces",
  ])("redirects %s to login when the session cookie is absent", (path) => {
    const response = proxy(new NextRequest(`https://monica.local${path}`));
    expect(response.headers.get("location")).toBe("https://monica.local/login");
  });

  it("lets the request reach server-side authorization when a session cookie exists", () => {
    const response = proxy(
      new NextRequest("https://monica.local/dashboard", {
        headers: { cookie: "quiosquero_session=session-value" },
      }),
    );
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("keeps the public login route available", () => {
    const response = proxy(new NextRequest("https://monica.local/login"));
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("CSRF origin check on API routes", () => {
  it("lets a same-origin POST through", () => {
    const response = proxy(
      new NextRequest("https://monica.local/api/auth/login", {
        method: "POST",
        headers: { origin: "https://monica.local" },
      }),
    );
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("rejects a POST without an Origin header with 403", async () => {
    const response = proxy(new NextRequest("https://monica.local/api/auth/login", { method: "POST" }));
    expect(response.status).toBe(403);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ error: "CSRF_VALIDATION_FAILED" });
  });

  it("rejects a POST from an external origin", async () => {
    const response = proxy(
      new NextRequest("https://monica.local/api/orders", {
        method: "POST",
        headers: { origin: "https://evil.example" },
      }),
    );
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "CSRF_VALIDATION_FAILED" });
  });

  it("rejects a POST with a malformed Origin", async () => {
    const response = proxy(
      new NextRequest("https://monica.local/api/orders", {
        method: "POST",
        headers: { origin: "not-a-valid-url" },
      }),
    );
    expect(response.status).toBe(403);
  });

  it("lets an API GET through without an Origin header", () => {
    const response = proxy(new NextRequest("https://monica.local/api/dashboard/overview"));
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("lets a POST through when Origin matches the forwarded host and proto", () => {
    const response = proxy(
      new NextRequest("http://internal:8080/api/orders", {
        method: "POST",
        headers: {
          origin: "https://app.monica.example",
          "x-forwarded-host": "app.monica.example",
          "x-forwarded-proto": "https",
        },
      }),
    );
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("rejects a POST whose Origin does not match the forwarded host", () => {
    const response = proxy(
      new NextRequest("http://internal:8080/api/orders", {
        method: "POST",
        headers: {
          origin: "https://evil.example",
          "x-forwarded-host": "app.monica.example",
          "x-forwarded-proto": "https",
        },
      }),
    );
    expect(response.status).toBe(403);
  });

  it("resolves the expected origin from the LAST forwarded host/proto in the chain", () => {
    // La lista separada por comas crece hacia el proxy más cercano a Next: un valor
    // atacante al principio no puede envenenar el origen esperado.
    const forwardedHeaders = {
      "x-forwarded-host": "attacker.example, app.monica.example",
      "x-forwarded-proto": "http, https",
    };
    const allowed = proxy(
      new NextRequest("http://internal:8080/api/orders", {
        method: "POST",
        headers: { ...forwardedHeaders, origin: "https://app.monica.example" },
      }),
    );
    expect(allowed.headers.get("x-middleware-next")).toBe("1");

    const rejected = proxy(
      new NextRequest("http://internal:8080/api/orders", {
        method: "POST",
        headers: { ...forwardedHeaders, origin: "https://attacker.example" },
      }),
    );
    expect(rejected.status).toBe(403);
  });
});
