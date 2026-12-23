import { describe, expect, it } from "vitest";
import { rememberRequest, takeRequest } from "./afterSignIn";

function store() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

describe("an assistant's request kept while signing in", () => {
  it("comes back once", () => {
    const s = store();
    rememberRequest("?client_id=a", s, 1000);
    expect(takeRequest(s, 2000)).toBe("?client_id=a");
    expect(takeRequest(s, 2000)).toBeNull();
  });

  it("is forgotten after ten minutes, or when it isn't a query", () => {
    const s = store();
    rememberRequest("?client_id=a", s, 0);
    expect(takeRequest(s, 10 * 60_000)).toBeNull();
    rememberRequest("//evil.example", s, 0);
    expect(takeRequest(s, 1)).toBeNull();
    s.setItem("bb-connect-request", "not json");
    expect(takeRequest(s, 1)).toBeNull();
  });
});
