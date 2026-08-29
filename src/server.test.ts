import { strict as assert } from "node:assert";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { assertNoSecret, FAKE_TOKEN, FAKE_TOKEN_2, routeFetch, SAMPLE_ME, stubFetch } from "../test/helpers.js";
import { FENN_TOOL_NAMES, FENN_TOOLS } from "./api/schemas.js";
import { MemoryCredentialProvider } from "./credentials/provider.js";
import { TokenResolver } from "./credentials/resolve.js";
import { createFennServer } from "./server.js";
import { REQUIRES_USER_INTERACTION_META } from "./tools/register.js";

async function connect(options: {
  env?: NodeJS.ProcessEnv;
  keychain?: MemoryCredentialProvider | null;
  fetch?: typeof fetch;
  log?: string[];
}) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const tokens = new TokenResolver(options.env ?? {}, options.keychain === undefined ? null : options.keychain);
  const log = options.log ?? [];
  const server = createFennServer({
    tokens,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    log: (line) => log.push(line),
  });
  const client = new Client({ name: "test-harness", version: "1.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return { client, server, tokens, log };
}

function text(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const first = result.content[0];
  return first && first.type === "text" ? first.text : "";
}

test("initialize succeeds and tools/list returns exactly the eight tools with verbatim schemas", async () => {
  const { client } = await connect({});
  assert.equal(client.getServerVersion()?.name, "fenn");
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map((tool) => tool.name),
    [...FENN_TOOL_NAMES],
  );
  for (const tool of tools) {
    const spec = FENN_TOOLS.find((entry) => entry.name === tool.name);
    assert.ok(spec);
    assert.deepEqual(tool.inputSchema, JSON.parse(JSON.stringify(spec.inputSchema)));
    assert.equal(tool.title, spec.title);
    assert.equal(tool.description, spec.description);
    assert.equal(tool.annotations?.readOnlyHint, spec.readOnly);
    assert.equal(tool.annotations?.destructiveHint, false);
    assert.equal(tool.annotations?.openWorldHint, false);
    if (spec.readOnly) {
      assert.equal(tool._meta?.["anthropic/requiresUserInteraction"], undefined);
    } else {
      assert.deepEqual(tool._meta, REQUIRES_USER_INTERACTION_META, `${tool.name} must require confirmation`);
      assert.equal(tool.annotations?.idempotentHint, false);
    }
  }
  assert.equal(
    tools
      .filter((tool) => tool.annotations?.readOnlyHint === false)
      .map((tool) => tool.name)
      .join(","),
    "fenn_send_message",
  );
  await client.close();
});

test("every tool is invocable through the MCP client and sends the right Fenn request", async () => {
  const { fetchImpl, calls } = stubFetch(200, { ok: true });
  const { client } = await connect({ keychain: new MemoryCredentialProvider(FAKE_TOKEN), fetch: fetchImpl });
  const inputs: Record<string, Record<string, unknown>> = {
    fenn_me: {},
    fenn_list_conversations: { limit: 5 },
    fenn_get_conversation_messages: { conversation_id: "conv_1", limit: 2 },
    fenn_search_messages: { query: "dinner", conversation_id: "all" },
    fenn_get_member_locations: {},
    fenn_get_member_location_history: { member_user_id: "u_1" },
    fenn_get_calendar_events: { mode: "next", count: 3 },
    fenn_send_message: { conversation_id: "conv_1", text: "hello", idempotency_key: "req-1" },
  };
  for (const spec of FENN_TOOLS) {
    const result = await client.callTool({ name: spec.name, arguments: inputs[spec.name] ?? {} });
    assert.equal(result.isError, undefined, `${spec.name}: ${text(result)}`);
    assert.deepEqual(JSON.parse(text(result)), { ok: true });
    const call = calls.at(-1);
    assert.ok(call);
    assert.equal((call.init.headers as Record<string, string>).Authorization, `Bearer ${FAKE_TOKEN}`);
    if (spec.operation.kind === "me") {
      assert.equal(call.url, "https://fenn.chat/api/v1/me");
      assert.equal(call.init.method, "GET");
    } else if (spec.operation.kind === "send_message") {
      assert.equal(call.url, "https://fenn.chat/api/v1/messages");
      assert.equal(call.init.method, "POST");
      assert.equal(call.init.body, JSON.stringify(inputs[spec.name] ?? {}));
    } else {
      assert.equal(call.url, `https://fenn.chat/api/v1/tools/${spec.operation.serverName}`);
      assert.equal(call.init.method, "POST");
      assert.equal(call.init.body, JSON.stringify(inputs[spec.name] ?? {}));
    }
  }
  await client.close();
});

test("invalid input is rejected locally with isError and no network access", async () => {
  const { fetchImpl, calls } = stubFetch(200, {});
  const { client } = await connect({ keychain: new MemoryCredentialProvider(FAKE_TOKEN), fetch: fetchImpl });
  const cases: Array<[string, Record<string, unknown>]> = [
    ["fenn_search_messages", {}],
    ["fenn_search_messages", { query: "x", extra: true }],
    ["fenn_list_conversations", { limit: 21 }],
    ["fenn_get_calendar_events", { mode: "soon" }],
    ["fenn_get_conversation_messages", { conversation_id: "has space" }],
    ["fenn_me", { anything: 1 }],
    ["fenn_send_message", { conversation_id: "c1" }],
    ["fenn_send_message", { conversation_id: "c1", text: "" }],
    ["fenn_send_message", { conversation_id: "c1", text: "x".repeat(4001) }],
    ["fenn_send_message", { conversation_id: "c1", text: "hi", idempotency_key: "bad key" }],
  ];
  for (const [name, args] of cases) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, true, `${name} ${JSON.stringify(args)}`);
  }
  assert.equal(calls.length, 0);
  await client.close();
});

test("invocation before setup returns clear guidance and never terminates the server", async () => {
  const log: string[] = [];
  const { client } = await connect({ keychain: new MemoryCredentialProvider(null), log });
  const first = await client.callTool({ name: "fenn_me", arguments: {} });
  assert.equal(first.isError, true);
  assert.match(text(first), /npx -y @fenn-chat\/mcp-server@[^ ]+ setup/);
  const second = await client.callTool({ name: "fenn_list_conversations", arguments: {} });
  assert.equal(second.isError, true);
  assert.equal(log.length, 1, "the unconfigured notice is logged once");
  assert.match(log[0] ?? "", /status=none code=not_configured/);
  const malformed = await connect({ env: { FENN_TOKEN: "fenn_bad" } });
  assert.match(
    text(await malformed.client.callTool({ name: "fenn_me", arguments: {} })),
    /FENN_TOKEN is set but is not a valid/,
  );
  await client.close();
  await malformed.client.close();
});

test("Fenn errors become isError results with guidance and the token never appears anywhere", async () => {
  const cases: Array<[number, Record<string, unknown>, RegExp]> = [
    [401, { error: "invalid_token" }, /revoked[\s\S]*rotate/],
    [403, { error: "forbidden" }, /cannot access/],
    [404, { error: "not_found" }, /not reachable/],
    [
      422,
      { error: "invalid_input", message: "bad", issues: [{ path: "limit", message: "too large" }] },
      /rejected the tool input: bad[\s\S]*- limit: too large/,
    ],
    [429, { error: "quota_exceeded", retryAfterSeconds: 9 }, /quota exceeded.*retry in 9s/],
    [503, { error: "upstream_failed" }, /temporarily unavailable/],
    [500, { error: "internal", message: `leak ${FAKE_TOKEN}` }, /temporarily unavailable/],
  ];
  for (const [status, body, expected] of cases) {
    const log: string[] = [];
    const { fetchImpl } = stubFetch(status, body);
    const { client } = await connect({ keychain: new MemoryCredentialProvider(FAKE_TOKEN), fetch: fetchImpl, log });
    const result = await client.callTool({ name: "fenn_me", arguments: {} });
    assert.equal(result.isError, true, `status ${status}`);
    assert.match(text(result), expected);
    assertNoSecret(JSON.stringify(result), FAKE_TOKEN);
    assertNoSecret(log.join("\n"), FAKE_TOKEN);
    assert.match(log[0] ?? "", new RegExp(`tool=fenn_me status=${status} code=${String(body.error)}`));
    await client.close();
  }
  const malformedJson = stubFetch(200, "<html>");
  const { client } = await connect({
    keychain: new MemoryCredentialProvider(FAKE_TOKEN),
    fetch: malformedJson.fetchImpl,
  });
  assert.match(text(await client.callTool({ name: "fenn_me", arguments: {} })), /non-JSON body/);
  await client.close();
});

test("network failure, timeout, and client-side cancellation are reported without leaking the token", async () => {
  const failing = (async () => {
    throw new Error(`ECONNREFUSED ${FAKE_TOKEN}`);
  }) as unknown as typeof fetch;
  const network = await connect({ keychain: new MemoryCredentialProvider(FAKE_TOKEN), fetch: failing });
  const failed = await network.client.callTool({ name: "fenn_me", arguments: {} });
  assert.equal(failed.isError, true);
  assert.match(text(failed), /Could not reach Fenn/);
  assertNoSecret(text(failed), FAKE_TOKEN);
  await network.client.close();

  const waiting = ((_input: unknown, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
    })) as typeof fetch;
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createFennServer({
    tokens: new TokenResolver({}, new MemoryCredentialProvider(FAKE_TOKEN)),
    fetch: waiting,
    timeoutMs: 20,
  });
  const client = new Client({ name: "t", version: "1" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const timedOut = await client.callTool({ name: "fenn_me", arguments: {} });
  assert.equal(timedOut.isError, true);
  assert.match(text(timedOut), /timeout/i);

  const controller = new AbortController();
  const server2 = createFennServer({
    tokens: new TokenResolver({}, new MemoryCredentialProvider(FAKE_TOKEN)),
    fetch: waiting,
  });
  const [ct2, st2] = InMemoryTransport.createLinkedPair();
  const client2 = new Client({ name: "t2", version: "1" });
  await server2.connect(st2);
  await client2.connect(ct2);
  const pending = client2.callTool({ name: "fenn_me", arguments: {} }, { signal: controller.signal });
  setTimeout(() => controller.abort("user clicked stop"), 10);
  await assert.rejects(pending);
  await client.close();
  await client2.close();
});

test("a 401 invalidates the cached token so rotation takes effect on the next call", async () => {
  const keychain = new MemoryCredentialProvider(FAKE_TOKEN);
  let seen: string[] = [];
  const fetchImpl = (async (_input: unknown, init?: RequestInit) => {
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? "";
    seen.push(auth ?? "");
    return auth === `Bearer ${FAKE_TOKEN_2}`
      ? new Response(JSON.stringify(SAMPLE_ME), { status: 200 })
      : new Response(JSON.stringify({ error: "invalid_token" }), { status: 401 });
  }) as typeof fetch;
  const { client } = await connect({ keychain, fetch: fetchImpl });
  assert.equal((await client.callTool({ name: "fenn_me", arguments: {} })).isError, true);
  await keychain.set(FAKE_TOKEN_2);
  const ok = await client.callTool({ name: "fenn_me", arguments: {} });
  assert.equal(ok.isError, undefined);
  assert.deepEqual(seen, [`Bearer ${FAKE_TOKEN}`, `Bearer ${FAKE_TOKEN_2}`]);
  seen = [];
  await client.close();
});

test("a read-only token calling fenn_send_message gets rotate guidance; conflict and writes_disabled are explained", async () => {
  const cases: Array<[number, Record<string, unknown>, RegExp]> = [
    [
      403,
      { error: "insufficient_scope", message: "This token cannot send messages" },
      /read-only[\s\S]*Read & send messages[\s\S]*fenn-mcp rotate/,
    ],
    [
      409,
      { error: "conflict", message: "idempotency_key was already used for a different message" },
      /idempotency_key/,
    ],
    [503, { error: "writes_disabled" }, /temporarily disabled; reads still work/],
  ];
  for (const [status, body, expected] of cases) {
    const { fetchImpl, calls } = stubFetch(status, body);
    const { client } = await connect({ keychain: new MemoryCredentialProvider(FAKE_TOKEN), fetch: fetchImpl });
    const result = await client.callTool({
      name: "fenn_send_message",
      arguments: { conversation_id: "c1", text: "hi" },
    });
    assert.equal(result.isError, true, `status ${status}`);
    assert.match(text(result), expected);
    assert.equal(calls[0]?.url, "https://fenn.chat/api/v1/messages");
    assertNoSecret(JSON.stringify(result), FAKE_TOKEN);
    await client.close();
  }
});

test("routeFetch helper serves per-path responses", async () => {
  const { fetchImpl } = routeFetch({ "/api/v1/me": { status: 200, body: SAMPLE_ME } });
  const response = await fetchImpl("https://fenn.chat/api/v1/me");
  assert.equal(response.status, 200);
});
