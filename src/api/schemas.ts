/**
 * The seven read-only Fenn tools and their v1 input contracts.
 *
 * Every `inputSchema` is a JSON Schema literal that mirrors the server's v1 manifest
 * (`GET /api/v1/tools`) field for field: bounds, patterns, enums, defaults, `required`,
 * and `additionalProperties: false`. The parity test in `schemas.test.ts` checks them
 * against the sanitized fixture in `test/fixtures/manifest.v1.snapshot.json`.
 */

export type FennToolName =
  | "fenn_me"
  | "fenn_list_conversations"
  | "fenn_get_conversation_messages"
  | "fenn_search_messages"
  | "fenn_get_member_locations"
  | "fenn_get_member_location_history"
  | "fenn_get_calendar_events";

export interface FennInputSchema {
  readonly type: "object";
  readonly properties: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly required?: readonly string[];
  readonly additionalProperties: false;
}

export interface FennToolSpec {
  readonly name: FennToolName;
  readonly title: string;
  readonly description: string;
  /** Fenn API tool name for `POST /api/v1/tools/{serverName}`; `null` means `GET /api/v1/me`. */
  readonly serverName: string | null;
  readonly inputSchema: FennInputSchema;
}

const ID_PATTERN = "^[A-Za-z0-9_-]{1,128}$";
const LOCAL_DATE_PATTERN = "^\\d{4}-\\d{2}-\\d{2}$";

const idString = (description: string) => ({ type: "string", pattern: ID_PATTERN, description }) as const;
const isoDateTime = (description: string) => ({ type: "string", format: "date-time", description }) as const;
const localDate = (description: string) => ({ type: "string", pattern: LOCAL_DATE_PATTERN, description }) as const;
const conversationScope = (description: string) =>
  ({
    anyOf: [
      { type: "string", const: "all" },
      { type: "string", pattern: ID_PATTERN },
    ],
    default: "all",
    description,
  }) as const;

export const FENN_TOOLS: readonly FennToolSpec[] = [
  {
    name: "fenn_me",
    title: "Fenn: me",
    serverName: null,
    description:
      "Read the Fenn account owner's profile: display name, time zone, and current location state " +
      "(null when no location has been reported). Call this first to learn the owner's uid and time zone.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "fenn_list_conversations",
    title: "Fenn: list conversations",
    serverName: "list_conversations",
    description:
      "List the account owner's Fenn conversations with their members (userId and name), the latest message, " +
      "and last activity. Returns the conversationId values that the other fenn_* tools accept.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 20, description: "Maximum results (default 10, max 20)." },
        member_name: {
          type: "string",
          minLength: 1,
          maxLength: 100,
          description: "Only conversations with a member whose name matches (case-insensitive).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "fenn_get_conversation_messages",
    title: "Fenn: read messages",
    serverName: "get_conversation_messages",
    description:
      "Read a page of messages (oldest first, up to 50) from one Fenn conversation. " +
      "Page backwards with `before` or forwards with `after` (ISO 8601 date-times).",
    inputSchema: {
      type: "object",
      properties: {
        conversation_id: idString("Conversation to read (a conversationId from fenn_list_conversations)."),
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Maximum messages (default 30, max 50)." },
        before: isoDateTime("Only messages sent before this ISO 8601 date-time (paging backwards)."),
        after: isoDateTime("Only messages sent after this ISO 8601 date-time."),
      },
      required: ["conversation_id"],
      additionalProperties: false,
    },
  },
  {
    name: "fenn_search_messages",
    title: "Fenn: search messages",
    serverName: "search_messages",
    description:
      "Semantically search the owner's Fenn messages by meaning. Pass a conversation_id from " +
      'fenn_list_conversations to search one conversation (3 quota units); "all" searches every conversation (10 units).',
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 500, description: "Semantic search query." },
        conversation_id: conversationScope(
          'A conversationId from fenn_list_conversations, or "all" for every conversation (default).',
        ),
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Maximum results (default 20, max 50)." },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "fenn_get_member_locations",
    title: "Fenn: current locations",
    serverName: "get_conversation_member_locations",
    description:
      "Read the current location and sharing state of each reachable Fenn member. Pass a conversation_id to " +
      'limit the read to one conversation (1 quota unit) or "all" for every conversation (3 units). ' +
      "People who do not share their location appear with shared=false and no location.",
    inputSchema: {
      type: "object",
      properties: {
        conversation_id: conversationScope(
          'A conversationId from fenn_list_conversations, or "all" for every conversation (default).',
        ),
      },
      additionalProperties: false,
    },
  },
  {
    name: "fenn_get_member_location_history",
    title: "Fenn: location history",
    serverName: "get_member_location_history",
    description:
      "Read shared place visits and trips for one member over a window of at most 30 days (default: the last 7 days). " +
      "The owner's own uid (from fenn_me) returns full history; other people only when they share live location and history.",
    inputSchema: {
      type: "object",
      properties: {
        member_user_id: idString("The owner's uid from fenn_me, or a member userId from fenn_list_conversations."),
        from: isoDateTime("Start of the window (ISO 8601); defaults to seven days before `to`."),
        to: isoDateTime("End of the window (ISO 8601); defaults to now. The window may span at most 30 days."),
      },
      required: ["member_user_id"],
      additionalProperties: false,
    },
  },
  {
    name: "fenn_get_calendar_events",
    title: "Fenn: calendar",
    serverName: "get_calendar_events",
    description:
      'Read calendar events. mode "next" returns upcoming events (count, default 5); mode "date_range" returns events ' +
      "between start and end (YYYY-MM-DD in the owner's local time, at most 366 days). Without conversation_id: the " +
      "owner's own calendar. With conversation_id: that conversation's events plus each member's calendar at the level " +
      "they share (full detail, availability only, or nothing).",
    inputSchema: {
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["next", "date_range"],
          description: "Use 'next' for upcoming events or 'date_range' for a start/end window.",
        },
        count: { type: "integer", minimum: 1, maximum: 50, description: "For 'next': number of events (default 5)." },
        start: localDate("For 'date_range': first day, YYYY-MM-DD in the owner's local time."),
        end: localDate("For 'date_range': last day, YYYY-MM-DD. The range may span at most 366 days."),
        conversation_id: idString(
          "Optional conversation whose events and shared member calendars should be read (from fenn_list_conversations).",
        ),
      },
      required: ["mode"],
      additionalProperties: false,
    },
  },
];

export const FENN_TOOL_NAMES: readonly FennToolName[] = FENN_TOOLS.map((tool) => tool.name);
export const FENN_TOOL_COUNT = 7;
