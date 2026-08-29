import { strict as assert } from "node:assert";

/** Deterministic, unmistakably fake tokens that satisfy the `fenn_` + 43 character shape. */
export const FAKE_TOKEN = `fenn_${"a".repeat(43)}`;
export const FAKE_TOKEN_2 = `fenn_${"b".repeat(43)}`;

export interface RecordedCall {
  url: string;
  init: RequestInit;
}

export function stubFetch(status: number, body: unknown, headers: Record<string, string> = {}) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    const text = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
    return new Response(text, { status, headers: { "Content-Type": "application/json", ...headers } });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

/** A fetch whose behaviour depends on the requested path. */
export function routeFetch(
  routes: Record<string, { status: number; body: unknown; headers?: Record<string, string> }>,
) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    const path = new URL(url).pathname;
    const route = routes[path];
    if (!route) return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
    const text = typeof route.body === "string" ? route.body : JSON.stringify(route.body);
    return new Response(text, {
      status: route.status,
      headers: { "Content-Type": "application/json", ...route.headers },
    });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

export function assertNoSecret(text: string, ...secrets: string[]): void {
  for (const secret of secrets) {
    assert.equal(text.includes(secret), false, `secret leaked into: ${text.slice(0, 200)}`);
  }
}

export const SAMPLE_ME = {
  uid: "u_fake0001",
  name: "Fake Owner",
  timeZone: "Etc/UTC",
  scope: "account.read",
  location: { activityType: "dwell", currentLocation: { latitude: 0, longitude: 0 } },
};
