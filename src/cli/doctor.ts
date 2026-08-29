import { FennApiError, FennClient, summarizeAccount } from "../api/client.js";
import { FENN_TOOL_COUNT, FENN_TOOL_NAMES } from "../api/schemas.js";
import { type ClaudeScope, type ClaudeStatus, MINIMUM_CLAUDE_VERSION } from "../claude/cli.js";
import {
  entryMatchesSpec,
  FENN_SERVER_NAME,
  localServerSpec,
  pinnedServerSpec,
  pinnedVersionOf,
} from "../claude/registration.js";
import { TOKEN_ENV } from "../credentials/env.js";
import { resolveToken } from "../credentials/resolve.js";
import { resolveVerifyTarget } from "../verify/mcp.js";
import { PACKAGE_NAME } from "../version.js";
import type { CommandDeps } from "./types.js";

export interface DoctorOptions {
  json?: boolean;
  /** Skip the network and server-spawn checks. */
  skipLive?: boolean;
}

export type FennMeStatus = "ok" | "revoked" | "rate_limited" | "not_configured" | "error" | "skipped";

export interface DoctorReport {
  schemaVersion: 1;
  package: { name: string; version: string; pinnedSpec: string };
  node: { version: string; platform: string; arch: string };
  credentialProvider: {
    kind: string;
    backend: string;
    service: string;
    account: string;
    available: boolean;
    reason: string | null;
  };
  token: { configured: boolean; source: "keychain" | "env" | null; envOverridePresent: boolean; envMalformed: boolean };
  claude: {
    installed: boolean;
    path: string | null;
    version: string | null;
    compatible: boolean | null;
    minimumVersion: string;
    configPath: string;
  };
  registration: {
    present: boolean;
    scope: ClaudeScope | null;
    command: string | null;
    args: string[] | null;
    envKeys: string[];
    pinnedVersion: string | null;
    matchesPinned: boolean;
    shadowedByScope: "local" | "project" | null;
    claudeStatus: ClaudeStatus | null;
  };
  server: {
    verifyCommand: string[] | null;
    verifySource: "registered" | "pinned" | "local" | null;
    starts: boolean | null;
    toolCount: number | null;
    exactlySevenTools: boolean | null;
    missing: string[];
    unexpected: string[];
    error: string | null;
  };
  fennMe: FennMeStatus;
  fennMeDetail: {
    scope: string | null;
    locationAvailable: boolean | null;
    canSend: boolean | null;
    retryAfterSeconds: number | null;
  };
  remediation: string[];
}

/** Recursively masks any key that looks like a secret; output is safe to paste into an issue. */
export function redactDoctorData(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactDoctorData);
  if (!value || typeof value !== "object") return value;
  const output: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (/token|authorization|secret|password/i.test(key) && typeof child !== "object") output[key] = "[redacted]";
    else output[key] = redactDoctorData(child);
  }
  return output;
}

export function applyFennMeResult(report: DoctorReport, error?: unknown): DoctorReport {
  const next = structuredClone(report);
  if (error === undefined) {
    next.fennMe = "ok";
    return next;
  }
  if (error instanceof FennApiError && error.status === 401) {
    next.fennMe = "revoked";
    next.remediation.push(
      "The Fenn token was revoked or is invalid. Create a new one in Fenn → Profile → Remote access, then run `fenn-mcp rotate`.",
    );
  } else if (error instanceof FennApiError && error.status === 429) {
    next.fennMe = "rate_limited";
    next.fennMeDetail.retryAfterSeconds = error.retryAfterSeconds ?? null;
    next.remediation.push(
      error.retryAfterSeconds === undefined
        ? "Fenn's rate limit was reached; retry later."
        : `Fenn's rate limit was reached; retry in ${error.retryAfterSeconds}s.`,
    );
  } else {
    next.fennMe = "error";
    next.remediation.push("The direct fenn_me check failed; check network access or see docs/TROUBLESHOOTING.md.");
  }
  return next;
}

export async function collectDoctorReport(deps: CommandDeps, options: DoctorOptions = {}): Promise<DoctorReport> {
  const info = deps.credentials.describe();
  const availability = await deps.credentials.isAvailable();
  const report: DoctorReport = {
    schemaVersion: 1,
    package: {
      name: PACKAGE_NAME,
      version: deps.packageVersion,
      pinnedSpec: `${PACKAGE_NAME}@${deps.packageVersion}`,
    },
    node: { version: process.version, platform: deps.platform, arch: process.arch },
    credentialProvider: {
      kind: info.kind,
      backend: info.backend,
      service: info.service,
      account: info.account,
      available: availability.available,
      reason: availability.available ? null : availability.reason,
    },
    token: {
      configured: false,
      source: null,
      envOverridePresent: deps.env[TOKEN_ENV] !== undefined,
      envMalformed: false,
    },
    claude: {
      installed: false,
      path: null,
      version: null,
      compatible: null,
      minimumVersion: MINIMUM_CLAUDE_VERSION,
      configPath: deps.claude.configPath(),
    },
    registration: {
      present: false,
      scope: null,
      command: null,
      args: null,
      envKeys: [],
      pinnedVersion: null,
      matchesPinned: false,
      shadowedByScope: null,
      claudeStatus: null,
    },
    server: {
      verifyCommand: null,
      verifySource: null,
      starts: null,
      toolCount: null,
      exactlySevenTools: null,
      missing: [],
      unexpected: [],
      error: null,
    },
    fennMe: "not_configured",
    fennMeDetail: { scope: null, locationAvailable: null, canSend: null, retryAfterSeconds: null },
    remediation: [],
  };

  if (!availability.available) report.remediation.push(`Credential store unavailable: ${availability.remediation}`);

  const resolution = await resolveToken(deps.env, availability.available ? deps.credentials : null);
  let token: string | null = null;
  if (resolution.status === "configured") {
    report.token.configured = true;
    report.token.source = resolution.source;
    token = resolution.token;
  } else if (resolution.status === "env_malformed") {
    report.token.envMalformed = true;
    report.remediation.push(`${TOKEN_ENV} is set but is not a valid Fenn token; unset or fix it.`);
  } else if (resolution.status === "keychain_unavailable") {
    report.remediation.push(`Stored token unreadable: ${resolution.remediation}`);
  } else {
    report.remediation.push("Run `fenn-mcp setup` to store a Fenn token and register the server with Claude Code.");
  }

  const spec = pinnedServerSpec(deps.packageVersion);
  const install = await deps.claude.locate();
  if (install) {
    report.claude = {
      ...report.claude,
      installed: true,
      path: install.path,
      version: install.version,
      compatible: install.compatible,
    };
    if (!install.compatible) {
      report.remediation.push(`Update Claude Code to ${MINIMUM_CLAUDE_VERSION} or later (found ${install.version}).`);
    }
    const entry = await deps.claude.readUserScopeEntry(FENN_SERVER_NAME);
    if (entry.entry) {
      const registered = entry.entry;
      report.registration.present = true;
      report.registration.scope = "user";
      report.registration.command = typeof registered.command === "string" ? registered.command : null;
      report.registration.args = Array.isArray(registered.args) ? registered.args.map(String) : null;
      report.registration.envKeys =
        registered.env && typeof registered.env === "object" ? Object.keys(registered.env) : [];
      report.registration.pinnedVersion = pinnedVersionOf(registered);
      report.registration.matchesPinned = entryMatchesSpec(registered, spec);
      if (report.registration.pinnedVersion === "latest") {
        report.remediation.push(
          `The registration runs "latest"; rerun \`fenn-mcp setup\` to pin ${report.package.pinnedSpec}.`,
        );
      } else if (!report.registration.matchesPinned && report.registration.pinnedVersion !== null) {
        report.remediation.push(
          `The registration pins ${PACKAGE_NAME}@${report.registration.pinnedVersion}; rerun \`fenn-mcp setup\` to pin ${report.package.pinnedSpec}.`,
        );
      }
    } else if (!entry.readable) {
      report.remediation.push(`Claude Code's config at ${entry.path} could not be read (${entry.error ?? "unknown"}).`);
    } else {
      report.remediation.push("No user-scope `fenn` MCP server is registered with Claude Code; run `fenn-mcp setup`.");
    }
    if (!options.skipLive) {
      try {
        const status = await deps.claude.getServer(FENN_SERVER_NAME);
        if (status.exists) {
          report.registration.claudeStatus = status.status;
          if (status.scope === "local" || status.scope === "project") {
            report.registration.shadowedByScope = status.scope;
            report.remediation.push(`A ${status.scope}-scope "fenn" server takes precedence inside that project.`);
          }
          if (status.status === "failed") {
            report.remediation.push(
              "Claude Code could not connect to the registered server; see docs/TROUBLESHOOTING.md.",
            );
          }
        }
      } catch (error) {
        report.remediation.push(error instanceof Error ? error.message : String(error));
      }
    }
  } else {
    report.remediation.push(
      "Claude Code (`claude`) was not found on PATH; install it or use another MCP client (docs/OTHER_CLIENTS.md).",
    );
  }

  if (!options.skipLive) {
    const registered = report.registration.present ? await deps.claude.readUserScopeEntry(FENN_SERVER_NAME) : null;
    const target = registered?.entry
      ? resolveVerifyTarget(registered.entry, spec)
      : resolveVerifyTarget(null, localServerSpec(deps.nodePath, deps.cliPath));
    report.server.verifyCommand = [target.command, ...target.args];
    report.server.verifySource = target.source;
    const result = await deps.verifier.verify(target);
    report.server.starts = result.error === null;
    report.server.toolCount = result.error === null ? result.toolNames.length : null;
    report.server.exactlySevenTools = result.ok;
    report.server.missing = result.missing;
    report.server.unexpected = result.unexpected;
    report.server.error = result.error;
    if (result.error) report.remediation.push(`The MCP server failed to start: ${result.error}`);
    else if (!result.ok) {
      report.remediation.push(
        `The MCP server exposes ${result.toolNames.length} tools instead of ${FENN_TOOL_COUNT}; reinstall ${report.package.pinnedSpec}.`,
      );
    }
  }

  let next = report;
  if (options.skipLive) {
    next.fennMe = token ? "skipped" : "not_configured";
  } else if (token) {
    try {
      const me = await new FennClient({
        token,
        fetch: deps.fetch,
        ...(deps.env.FENN_BASE_URL ? { baseUrl: deps.env.FENN_BASE_URL } : {}),
      }).me();
      const summary = summarizeAccount(me);
      next = applyFennMeResult(report);
      next.fennMeDetail.scope = summary.scope;
      next.fennMeDetail.locationAvailable = summary.locationAvailable;
      next.fennMeDetail.canSend = summary.canSend;
    } catch (error) {
      next = applyFennMeResult(report, error);
    }
  }
  return redactDoctorData(next) as DoctorReport;
}

export function formatDoctorText(report: DoctorReport): string {
  const yesNo = (value: boolean | null) => (value === null ? "n/a" : value ? "yes" : "no");
  const lines = [
    `Package: ${report.package.name} ${report.package.version}`,
    `Node: ${report.node.version} (${report.node.platform} ${report.node.arch})`,
    `Credential store: ${report.credentialProvider.backend} — available: ${yesNo(report.credentialProvider.available)}`,
    `Token configured: ${yesNo(report.token.configured)}${report.token.source ? ` (source: ${report.token.source})` : ""}`,
    `Claude Code installed: ${yesNo(report.claude.installed)}${report.claude.version ? ` (${report.claude.version}, compatible: ${yesNo(report.claude.compatible)})` : ""}`,
    `Claude registration (user scope): ${yesNo(report.registration.present)}${
      report.registration.command
        ? ` — ${[report.registration.command, ...(report.registration.args ?? [])].join(" ")}`
        : ""
    }${report.registration.present ? ` — pinned: ${report.registration.pinnedVersion ?? "n/a"}, matches this version: ${yesNo(report.registration.matchesPinned)}` : ""}`,
    `Claude connection status: ${report.registration.claudeStatus ?? "n/a"}`,
    `MCP server starts: ${yesNo(report.server.starts)}${report.server.toolCount !== null ? ` — tools: ${report.server.toolCount}/${FENN_TOOL_COUNT} (exact: ${yesNo(report.server.exactlySevenTools)})` : ""}`,
    `Direct fenn_me: ${report.fennMe}${report.fennMeDetail.scope ? ` (scope ${report.fennMeDetail.scope}, location data ${report.fennMeDetail.locationAvailable ? "available" : "not reported"}, can send messages: ${yesNo(report.fennMeDetail.canSend)})` : ""}`,
  ];
  if (report.remediation.length) lines.push("Remediation:", ...report.remediation.map((item) => `- ${item}`));
  return lines.join("\n");
}

export const EXPECTED_TOOL_NAMES: readonly string[] = FENN_TOOL_NAMES;
