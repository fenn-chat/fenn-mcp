import { strict as assert } from "node:assert";
import { test } from "node:test";
import { FAKE_TOKEN, stubFetch } from "../../test/helpers.js";
import { DEFAULT_BASE_URL, FennApiError, FennClient, summarizeAccount } from "./client.js";

test("fenn_me constructs GET /api/v1/me with a bearer token and no body", async () => {
  const { fetchImpl, calls } = stubFetch(200, { uid: "fake-user", scope: "account.read", location: null });
  const result = await new FennClient({ token: FAKE_TOKEN, fetch: fetchImpl }).me();
  assert.deepEqual(result, { uid: "fake-user", scope: "account.read", location: null });
  assert.equal(calls[0]?.url, `${DEFAULT_BASE_URL}/api/v1/me`);
  assert.equal(calls[0]?.init.method, "GET");
  const headers = calls[0]?.init.headers as Record<string, string>;
  assert.equal(headers.Authorization, `Bearer ${FAKE_TOKEN}`);
  assert.equal(headers.Accept, "application/json");
  assert.equal(headers["Content-Type"], undefined);
  assert.equal(calls[0]?.init.body, undefined);
});

test("forwarded tools use POST JSON and normalize baseUrl", async () => {
  const { fetchImpl, calls } = stubFetch(200, { results: [] });
  const client = new FennClient({ token: FAKE_TOKEN, baseUrl: "http://127.0.0.1:5050/", fetch: fetchImpl });
  await client.callTool("search_messages", { query: "dinner" });
  assert.equal(calls[0]?.url, "http://127.0.0.1:5050/api/v1/tools/search_messages");
  assert.equal(calls[0]?.init.method, "POST");
  assert.equal(calls[0]?.init.body, JSON.stringify({ query: "dinner" }));
  assert.equal((calls[0]?.init.headers as Record<string, string> | undefined)?.["Content-Type"], "application/json");
});

test("401, 403, 404, 422, 429, and 5xx responses retain useful guidance", async () => {
  const cases: Array<[number, Record<string, unknown>, Record<string, string>, (error: FennApiError) => void]> = [
    [401, { error: "invalid_token" }, {}, (error) => assert.match(error.message, /revoked.*rotate/s)],
    [403, { error: "forbidden" }, {}, (error) => assert.match(error.message, /cannot access/)],
    [404, { error: "not_found" }, {}, (error) => assert.match(error.message, /not reachable/)],
    [404, { error: "fenn_conversation_missing" }, {}, (error) => assert.match(error.message, /open Fenn once/)],
    [
      422,
      {
        error: "invalid_input",
        message: "Input does not match the tool schema",
        issues: [{ path: "limit", message: "too large" }],
      },
      {},
      (error) => {
        assert.deepEqual(error.issues, [{ path: "limit", message: "too large" }]);
        assert.match(error.message, /rejected the tool input/);
      },
    ],
    [429, { error: "quota_exceeded", retryAfterSeconds: 42 }, {}, (error) => assert.equal(error.retryAfterSeconds, 42)],
    [
      429,
      { error: "quota_exceeded", message: "used 1000/1000 today" },
      { "Retry-After": "7" },
      (error) => {
        assert.equal(error.retryAfterSeconds, 7);
        assert.match(error.message, /used 1000\/1000 today.*retry in 7s/);
      },
    ],
    [429, { error: "quota_exceeded" }, {}, (error) => assert.equal(error.retryAfterSeconds, undefined)],
    [
      429,
      { error: "too_many_attempts", retryAfterSeconds: 3600 },
      {},
      (error) => assert.match(error.message, /retry in 3600s/),
    ],
    [503, { error: "upstream_failed" }, {}, (error) => assert.match(error.message, /temporarily unavailable/)],
    [503, { error: "remote_access_disabled" }, {}, (error) => assert.match(error.message, /temporarily disabled/)],
    [500, { error: "internal" }, {}, (error) => assert.match(error.message, /temporarily unavailable/)],
  ];
  for (const [status, body, headers, check] of cases) {
    const { fetchImpl } = stubFetch(status, body, headers);
    await assert.rejects(new FennClient({ token: FAKE_TOKEN, fetch: fetchImpl }).me(), (error: unknown) => {
      assert.ok(error instanceof FennApiError);
      assert.equal(error.status, status);
      assert.equal(error.code, body.error);
      assert.equal(JSON.stringify(error).includes(FAKE_TOKEN), false);
      assert.equal(error.message.includes(FAKE_TOKEN), false);
      assert.equal(error.cause, undefined);
      check(error);
      return true;
    });
  }
});

test("server, issue, and network error text cannot leak the bearer token", async () => {
  const { fetchImpl } = stubFetch(500, { error: "internal", message: `bad ${FAKE_TOKEN}` });
  await assert.rejects(new FennClient({ token: FAKE_TOKEN, fetch: fetchImpl }).me(), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal(error.message.includes(FAKE_TOKEN), false);
    return true;
  });

  const withIssues = stubFetch(422, {
    error: "invalid_input",
    issues: [{ path: `q_${FAKE_TOKEN}`, message: `echo ${FAKE_TOKEN}` }],
  });
  await assert.rejects(new FennClient({ token: FAKE_TOKEN, fetch: withIssues.fetchImpl }).me(), (error: unknown) => {
    assert.ok(error instanceof FennApiError);
    assert.equal(JSON.stringify(error.issues).includes(FAKE_TOKEN), false);
    return true;
  });

  const failingFetch = (async () => {
    throw new Error(`network included ${FAKE_TOKEN}`);
  }) as unknown as typeof fetch;
  await assert.rejects(new FennClient({ token: FAKE_TOKEN, fetch: failingFetch }).me(), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal(error.message.includes(FAKE_TOKEN), false);
    assert.match(error.message, /Could not reach Fenn/);
    return true;
  });
});

test("non-JSON failures map to http status codes and 2xx non-JSON is rejected", async () => {
  const { fetchImpl } = stubFetch(502, "<html>bad gateway</html>");
  await assert.rejects(new FennClient({ token: FAKE_TOKEN, fetch: fetchImpl }).me(), (error: unknown) => {
    assert.ok(error instanceof FennApiError);
    assert.equal(error.code, "http_502");
    return true;
  });
  const okHtml = stubFetch(200, "<html>not json</html>");
  await assert.rejects(new FennClient({ token: FAKE_TOKEN, fetch: okHtml.fetchImpl }).me(), /non-JSON body/);
});

test("abort before and during a request is preserved", async () => {
  const { fetchImpl, calls } = stubFetch(200, {});
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(new FennClient({ token: FAKE_TOKEN, fetch: fetchImpl }).me(controller.signal), /abort/i);
  assert.equal(calls.length, 0);

  const waitingFetch = ((_input: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
    })) as typeof fetch;
  const midFlight = new AbortController();
  const request = new FennClient({ token: FAKE_TOKEN, fetch: waitingFetch }).me(midFlight.signal);
  midFlight.abort(new DOMException("cancelled by client", "AbortError"));
  await assert.rejects(request, (error: unknown) => {
    assert.ok(error instanceof DOMException);
    assert.equal(error.name, "AbortError");
    return true;
  });
});

test("requests time out even when the caller does not provide a signal", async () => {
  const waitingFetch = ((_input: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
    })) as typeof fetch;
  const client = new FennClient({ token: FAKE_TOKEN, fetch: waitingFetch, timeoutMs: 5 });
  await assert.rejects(client.me(), /Could not reach Fenn.*timeout/i);
});

test("bad configuration and tool names fail locally", () => {
  assert.throws(() => new FennClient({ token: "" }), /fenn-mcp setup/);
  assert.throws(() => new FennClient({ token: "fenn_too-short" }), /fenn-mcp setup/);
  assert.throws(() => new FennClient({ token: FAKE_TOKEN, baseUrl: "fenn.chat" }), /http/);
  assert.throws(() => new FennClient({ token: FAKE_TOKEN, baseUrl: "https://user:pass@fenn.chat" }), /credentials/);
  assert.throws(() => new FennClient({ token: FAKE_TOKEN, baseUrl: "https://fenn.chat/path" }), /origin/);
  assert.throws(() => new FennClient({ token: FAKE_TOKEN }).callTool("../etc", {}), /Invalid Fenn tool name/);
});

test("summarizeAccount keeps only scope, a location boolean, and whether the token can send", () => {
  assert.deepEqual(summarizeAccount({ uid: "u", name: "n", scope: "account.read", location: { lat: 1 } }), {
    scope: "account.read",
    locationAvailable: true,
    canSend: false,
  });
  assert.deepEqual(summarizeAccount({ scope: "account.read", location: null }), {
    scope: "account.read",
    locationAvailable: false,
    canSend: false,
  });
  assert.deepEqual(summarizeAccount(null), { scope: "account.read", locationAvailable: false, canSend: false });
  assert.equal(summarizeAccount({ scope: "account.write", location: null }).canSend, true);
  assert.equal(summarizeAccount({ scope: "account.read", capabilities: ["read", "send_messages"] }).canSend, true);
});

test("sendMessage posts to /api/v1/messages and the write-specific errors are explained without the token", async () => {
  const { fetchImpl, calls } = stubFetch(201, {
    messageId: "m1",
    conversationId: "c1",
    sentAt: "2026-08-29T00:00:00.000Z",
  });
  const result = await new FennClient({ token: FAKE_TOKEN, fetch: fetchImpl }).sendMessage({
    conversation_id: "c1",
    text: "hi",
  });
  assert.deepEqual(result, { messageId: "m1", conversationId: "c1", sentAt: "2026-08-29T00:00:00.000Z" });
  assert.equal(calls[0]?.url, `${DEFAULT_BASE_URL}/api/v1/messages`);
  assert.equal(calls[0]?.init.method, "POST");
  assert.equal(calls[0]?.init.body, JSON.stringify({ conversation_id: "c1", text: "hi" }));

  const cases: Array<[number, string, RegExp]> = [
    [403, "insufficient_scope", /read-only.*rotate/],
    [409, "conflict", /idempotency_key/],
    [503, "writes_disabled", /temporarily disabled/],
  ];
  for (const [status, code, expected] of cases) {
    const failing = stubFetch(status, { error: code, message: `denied ${FAKE_TOKEN}` });
    await assert.rejects(
      new FennClient({ token: FAKE_TOKEN, fetch: failing.fetchImpl }).sendMessage({
        conversation_id: "c1",
        text: "hi",
      }),
      (error: unknown) => {
        assert.ok(error instanceof FennApiError);
        assert.equal(error.code, code);
        assert.match(error.message, expected);
        assert.equal(error.message.includes(FAKE_TOKEN), false);
        return true;
      },
    );
  }
});
