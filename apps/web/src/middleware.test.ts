import { describe, it, expect } from "vitest";
import { middleware } from "../middleware";
import { NextRequest } from "next/server";

function makeReq(pathname: string, cookie?: string) {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  return new NextRequest(`http://localhost${pathname}`, { headers });
}

describe("middleware", () => {
  it("redirects protected routes to /login when no session cookie", async () => {
    const res = await middleware(makeReq("/dashboard"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login");
  });

  it("lets /login through without a session", async () => {
    const res = await middleware(makeReq("/login"));
    expect(res.status).not.toBe(307);
    expect(res.headers.get("location")).toBeNull();
  });

  it("lets api routes through without a session", async () => {
    const res = await middleware(makeReq("/api/system/status"));
    expect(res.status).not.toBe(307);
  });

  it("lets a sessioned protected request through", async () => {
    const res = await middleware(makeReq("/dashboard", "ssa_session=abc123"));
    expect(res.status).not.toBe(307);
  });

  it("lets static assets through", async () => {
    const res = await middleware(makeReq("/_next/static/chunks/main.js"));
    expect(res.status).not.toBe(307);
  });
});
