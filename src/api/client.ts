/** A small, read-only client for Fenn's remote access API (v1). */

export const DEFAULT_BASE_URL = "https://fenn.chat";
export const TOKEN_PATTERN = /^fenn_[A-Za-z0-9_-]{43}$/;
export const TOKEN_SCOPE = "account.read";

export interface FennClientOptions {
  token: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Per-request timeout; defaults to 15 seconds. */
  timeoutMs?: number;
}

export interface FennApiIssue {
  path: string;
  message: string;
}

export class FennApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSeconds?: number;
  readonly issues?: FennApiIssue[];

  constructor(
    status: number,
    code: string,
    message: string,
    extra: { retryAfterSeconds?: number; issues?: FennApiIssue[] } = {},
  ) {
    super(message);
    this.name = "FennApiError";
    this.status = status;
    this.code = code;
    if (extra.retryAfterSeconds !== undefined) this.retryAfterSeconds = extra.retryAfterSeconds;
    if (extra.issues !== undefined) this.issues = extra.issues;
  }
}

function retrySuffix(retryAfterSeconds?: number): string {
  return retryAfterSeconds === undefined ? "" : `; retry in ${retryAfterSeconds}s`;
}

function describe(status: number, code: string, message?: string, retryAfterSeconds?: number): string {
  switch (code) {
    case "invalid_token":
      return "Fenn rejected the token. It may have been revoked; create a new token in Fenn → Profile → Remote access, then run `fenn-mcp rotate`.";
    case "remote_access_disabled":
      return "Fenn remote access is temporarily disabled.";
    case "quota_exceeded":
      return `Fenn API quota exceeded${message ? ` (${message})` : ""}${retrySuffix(retryAfterSeconds)}.`;
    case "too_many_attempts":
      return `Too many rejected tokens from this address${retrySuffix(retryAfterSeconds)}.`;
    case "quota_unavailable":
    case "lookup_failed":
    case "upstream_failed":
    case "internal":
      return `Fenn is temporarily unavailable (${code}); retry shortly.`;
    case "forbidden":
      return "The Fenn account cannot access that conversation or person.";
    case "insufficient_scope":
      return 'This token is read-only and cannot send messages. Create a token with send access in Fenn → Profile → Remote access (choose "Read & send messages"), then run `fenn-mcp rotate`.';
    case "conflict":
      return `Fenn refused the send${message ? `: ${message}` : ""}. Use a new idempotency_key for a different message.`;
    case "writes_disabled":
      return "Sending messages through Fenn remote access is temporarily disabled; reads still work.";
    case "not_found":
      return "That conversation or person is not reachable through this Fenn account.";
    case "unknown_tool":
      return "Fenn does not offer that tool for remote access.";
    case "fenn_conversation_missing":
      return "The account owner has not opened their private Fenn chat yet; open Fenn once, then retry.";
    case "invalid_input":
      return `Fenn rejected the tool input${message ? `: ${message}` : ""}.`;
    case "payload_too_large":
      return "The tool input is too large for Fenn (8 KB maximum).";
    default:
      return `Fenn API error ${status} (${code})${message ? `: ${message}` : ""}.`;
  }
}

export function normalizeBaseUrl(baseUrl?: string): string {
  const value = (baseUrl ?? "").trim() || DEFAULT_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("Fenn baseUrl must be a valid http:// or https:// origin");
  }
  if (!/^https?:$/.test(parsed.protocol)) throw new Error("Fenn baseUrl must start with http:// or https://");
  if (parsed.username || parsed.password) throw new Error("Fenn baseUrl must not contain credentials");
  if (parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error("Fenn baseUrl must be an origin without a path, query, or hash");
  }
  return parsed.origin;
}

export function isTokenShaped(token: unknown): token is string {
  return typeof token === "string" && TOKEN_PATTERN.test(token);
}

export function assertTokenShape(token: unknown): asserts token is string {
  if (!isTokenShaped(token)) {
    throw new Error(
      "Fenn is not configured. Create a read-only token in Fenn (Profile → Remote access), then run `fenn-mcp setup`.",
    );
  }
}

export class FennClient {
  private readonly token: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: FennClientOptions) {
    assertTokenShape(options.token);
    this.token = options.token;
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    if (!Number.isFinite(this.timeoutMs) || this.timeoutMs <= 0) throw new Error("Fenn timeoutMs must be positive");
  }

  get origin(): string {
    return this.baseUrl;
  }

  me(signal?: AbortSignal): Promise<unknown> {
    return this.request("GET", "/api/v1/me", undefined, signal);
  }

  tools(signal?: AbortSignal): Promise<unknown> {
    return this.request("GET", "/api/v1/tools", undefined, signal);
  }

  callTool(name: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(name)) throw new Error(`Invalid Fenn tool name: ${name}`);
    return this.request("POST", `/api/v1/tools/${name}`, params, signal);
  }

  /** `POST /api/v1/messages` — the one write, available to tokens with send access only. */
  sendMessage(params: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    return this.request("POST", "/api/v1/messages", params, signal);
  }

  private redact(value: string): string {
    return value.replaceAll(this.token, "[redacted]");
  }

  private async request(method: "GET" | "POST", path: string, body?: unknown, signal?: AbortSignal): Promise<unknown> {
    signal?.throwIfAborted();
    // A referenced timer (unlike AbortSignal.timeout, whose timer is unref'd) so the timeout
    // always fires even when nothing else keeps the event loop alive.
    const timeout = new AbortController();
    const timer = setTimeout(
      () => timeout.abort(new DOMException(`timeout after ${this.timeoutMs} ms`, "TimeoutError")),
      this.timeoutMs,
    );
    const requestSignal = signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      Accept: "application/json",
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";

    let response: Response;
    let text: string;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: requestSignal,
      });
      text = await response.text();
    } catch (error) {
      if (signal?.aborted) throw error;
      const reason = error instanceof Error ? this.redact(error.message) : "unknown network error";
      throw new Error(`Could not reach Fenn at ${this.baseUrl}: ${reason}`);
    } finally {
      clearTimeout(timer);
    }

    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }

    if (response.ok) {
      if (parsed === null && text) throw new Error(`Fenn answered ${response.status} with a non-JSON body`);
      return parsed;
    }

    const errorBody = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
    const rawCode = typeof errorBody.error === "string" ? errorBody.error : `http_${response.status}`;
    const code = this.redact(rawCode);
    const rawMessage = typeof errorBody.message === "string" ? errorBody.message : undefined;
    const message = rawMessage === undefined ? undefined : this.redact(rawMessage);
    const headerRetry = Number(response.headers.get("Retry-After"));
    const retryAfterSeconds =
      typeof errorBody.retryAfterSeconds === "number"
        ? errorBody.retryAfterSeconds
        : Number.isFinite(headerRetry) && headerRetry > 0
          ? headerRetry
          : undefined;
    const issues = Array.isArray(errorBody.issues)
      ? (errorBody.issues as Array<{ path?: unknown; message?: unknown }>).map((issue) => ({
          path: this.redact(String(issue.path)),
          message: this.redact(String(issue.message)),
        }))
      : undefined;
    throw new FennApiError(response.status, code, describe(response.status, code, message, retryAfterSeconds), {
      ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
      ...(issues === undefined ? {} : { issues }),
    });
  }
}

export const SEND_SCOPE = "account.write";

export interface AccountSummary {
  scope: string;
  locationAvailable: boolean;
  /** Whether the token may send messages (`capabilities` includes `send_messages`, or the scope says so). */
  canSend: boolean;
}

/** The only fields of `GET /api/v1/me` that setup and doctor ever surface. */
export function summarizeAccount(value: unknown): AccountSummary {
  const record = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const scope = typeof record.scope === "string" ? record.scope : TOKEN_SCOPE;
  const capabilities = Array.isArray(record.capabilities) ? record.capabilities : [];
  return {
    scope,
    locationAvailable: record.location !== null && record.location !== undefined,
    canSend: capabilities.includes("send_messages") || scope === SEND_SCOPE,
  };
}
