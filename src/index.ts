import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectListParams, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-noaa-swpc-alerts";
const VERSION = "0.1.0";
const SUBJECT_KIND = "noaa.swpc.alert";
const DEFAULT_ALERTS_URL = "https://services.swpc.noaa.gov/products/alerts.json";
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

interface Config {
  alertsUrl: string;
  productId?: string;
  messageCode?: string;
  severity?: string;
  query?: string;
  limit: number;
}

interface SwpcRawAlert {
  product_id?: string;
  issue_datetime?: string;
  message?: string;
  [key: string]: unknown;
}

interface BulletinMetadata {
  messageCode?: string;
  serialNumber?: string;
  issueTime?: string;
  messageType: string;
  headline?: string;
  thresholdReached?: string;
  validFrom?: string;
  validTo?: string;
  activeWarning?: string;
  warningConditions?: string;
  potentialImpacts?: string;
}

interface SwpcAlert {
  productId: string;
  issueDatetime?: string;
  issueAt: string;
  message: string;
  messageCode?: string;
  serialNumber?: string;
  issueTime?: string;
  messageType: string;
  headline?: string;
  thresholdReached?: string;
  validFrom?: string;
  validTo?: string;
  activeWarning?: string;
  warningConditions?: string;
  potentialImpacts?: string;
  raw: SwpcRawAlert;
}

const MONTHS: Record<string, string> = {
  jan: "01",
  january: "01",
  feb: "02",
  february: "02",
  mar: "03",
  march: "03",
  apr: "04",
  april: "04",
  may: "05",
  jun: "06",
  june: "06",
  jul: "07",
  july: "07",
  aug: "08",
  august: "08",
  sep: "09",
  sept: "09",
  september: "09",
  oct: "10",
  october: "10",
  nov: "11",
  november: "11",
  dec: "12",
  december: "12",
};

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function readPositiveInt(raw: string | undefined, fallback: number, max: number): number {
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(value, max);
}

function readConfig(): Config {
  return {
    alertsUrl: optionalEnv("NOAA_SWPC_ALERTS_URL") ?? DEFAULT_ALERTS_URL,
    productId: optionalEnv("NOAA_SWPC_PRODUCT_ID"),
    messageCode: optionalEnv("NOAA_SWPC_MESSAGE_CODE"),
    severity: optionalEnv("NOAA_SWPC_SEVERITY"),
    query: optionalEnv("NOAA_SWPC_QUERY"),
    limit: readPositiveInt(optionalEnv("NOAA_SWPC_LIMIT"), DEFAULT_LIMIT, MAX_LIMIT),
  };
}

function normalized(value: string | number | undefined | null, maxLength = 80): string | undefined {
  const label = String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return label ? label.slice(0, maxLength).replace(/-+$/g, "") : undefined;
}

function compactText(value: string, maxLength = 260): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trim()}...` : text;
}

function parseSwpcTime(value: string | undefined, fallback = "1970-01-01T00:00:00.000Z"): string {
  const raw = value?.trim();
  if (!raw) return fallback;
  const isoish = raw.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?$/);
  if (isoish) {
    const [, year, month, day, hour, minute, second = "00", fraction = ""] = isoish;
    const millis = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}${fraction}Z`);
    return Number.isFinite(millis) ? new Date(millis).toISOString() : fallback;
  }
  const bulletin = raw.match(/^(\d{4})\s+([A-Za-z]+)\s+(\d{1,2})\s+(\d{2})(\d{2})\s+UTC$/i);
  if (bulletin) {
    const year = bulletin[1];
    const monthName = bulletin[2];
    const day = bulletin[3];
    const hour = bulletin[4];
    const minute = bulletin[5];
    if (!year || !monthName || !day || !hour || !minute) return fallback;
    const month = MONTHS[monthName.toLowerCase()];
    if (month) {
      const millis = Date.parse(`${year}-${month}-${day.padStart(2, "0")}T${hour}:${minute}:00Z`);
      return Number.isFinite(millis) ? new Date(millis).toISOString() : fallback;
    }
  }
  const millis = Date.parse(raw.replace(/\s+UTC$/i, " UTC"));
  return Number.isFinite(millis) ? new Date(millis).toISOString() : fallback;
}

function messageLines(message: string): string[] {
  return message.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").map((line) => line.trim()).filter(Boolean);
}

function lineValue(lines: string[], label: string): string | undefined {
  const prefix = `${label.toLowerCase()}:`;
  const line = lines.find((candidate) => candidate.toLowerCase().startsWith(prefix));
  if (!line) return undefined;
  return line.slice(line.indexOf(":") + 1).trim() || undefined;
}

function normalizedMessageType(raw: string | undefined): string {
  const value = normalized(raw) ?? "message";
  if (value.includes("alert")) return "alert";
  if (value.includes("warning")) return "warning";
  if (value.includes("watch")) return "watch";
  if (value.includes("summary")) return "summary";
  if (value.includes("cancel")) return "cancelled";
  return value;
}

function headlineFromLines(lines: string[]): Pick<BulletinMetadata, "messageType" | "headline"> {
  for (const line of lines) {
    const match = line.match(/^([A-Z][A-Z /-]+):\s*(.+)$/);
    if (!match) continue;
    const rawType = match[1]?.trim();
    const headline = match[2]?.trim();
    const type = normalizedMessageType(rawType);
    if (["alert", "warning", "watch", "summary", "cancelled"].includes(type) && headline) {
      return { messageType: type, headline };
    }
  }
  return { messageType: "message", headline: lines[0] };
}

function potentialImpacts(message: string): string | undefined {
  const match = message.match(/Potential Impacts:\s*([\s\S]+)$/i);
  if (!match?.[1]) return undefined;
  return compactText(match[1], 600);
}

function parseBulletin(message: string): BulletinMetadata {
  const lines = messageLines(message);
  const headline = headlineFromLines(lines);
  return {
    ...headline,
    messageCode: lineValue(lines, "Space Weather Message Code"),
    serialNumber: lineValue(lines, "Serial Number"),
    issueTime: lineValue(lines, "Issue Time"),
    thresholdReached: lineValue(lines, "Threshold Reached"),
    validFrom: lineValue(lines, "Valid From"),
    validTo: lineValue(lines, "Valid To"),
    activeWarning: lineValue(lines, "Active Warning"),
    warningConditions: lineValue(lines, "Warning Conditions"),
    potentialImpacts: potentialImpacts(message),
  };
}

function alertsUrl(config: Config): URL {
  return new URL(config.alertsUrl);
}

function encodePayload(alert: SwpcAlert): string {
  return Buffer.from(JSON.stringify(alert), "utf8").toString("base64url");
}

function decodePayload(payload: string): SwpcAlert {
  return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as SwpcAlert;
}

function alertSubjectId(alert: SwpcAlert): string {
  return `${SUBJECT_KIND}:${encodeURIComponent(alert.productId)}:${encodeURIComponent(alert.issueAt)}:${encodePayload(alert)}`;
}

function parseAlertSubjectId(id: string): SwpcAlert {
  const raw = id.startsWith(`${SUBJECT_KIND}:`) ? id.slice(`${SUBJECT_KIND}:`.length) : id;
  const parts = raw.split(":");
  if (parts.length < 3) throw new Error(`expected id '${SUBJECT_KIND}:<product>:<issue-at>:<payload>', got '${id}'`);
  const payload = parts.slice(2).join(":");
  if (!payload) throw new Error(`expected id '${SUBJECT_KIND}:<product>:<issue-at>:<payload>', got '${id}'`);
  return decodePayload(payload);
}

function alertUrl(_alert: SwpcAlert): string {
  return "https://www.swpc.noaa.gov/products/alerts-watches-and-warnings";
}

function nativeStatus(alert: SwpcAlert): string {
  return alert.messageType;
}

function statusFromAlert(_alert: SwpcAlert): SubjectStatus {
  return "done";
}

function priorityFromAlert(alert: SwpcAlert): number {
  switch (nativeStatus(alert)) {
    case "alert":
      return 4;
    case "warning":
      return 3;
    case "watch":
      return 2;
    default:
      return 1;
  }
}

function labelsFromAlert(alert: SwpcAlert): string[] {
  const labels = new Set<string>(["noaa", "swpc", "space-weather", nativeStatus(alert)]);
  labels.add(`product:${normalized(alert.productId) ?? alert.productId}`);
  if (alert.messageCode) labels.add(`code:${normalized(alert.messageCode) ?? alert.messageCode}`);
  if (alert.activeWarning) labels.add(`active-warning:${normalized(alert.activeWarning) ?? alert.activeWarning}`);
  return [...labels];
}

function subjectFromAlert(alert: SwpcAlert): Subject {
  const headline = alert.headline ?? alert.productId;
  const type = nativeStatus(alert).toUpperCase();
  return {
    id: alertSubjectId(alert),
    kind: SUBJECT_KIND,
    title: `${type}: ${headline}`,
    description: compactText(alert.message),
    status: statusFromAlert(alert),
    created_at: alert.issueAt,
    updated_at: alert.issueAt,
    labels: labelsFromAlert(alert),
    assignee: undefined,
    url: alertUrl(alert),
    native_status: nativeStatus(alert),
    priority: priorityFromAlert(alert),
    custom: {
      product_id: alert.productId,
      issue_datetime: alert.issueDatetime,
      issue_at: alert.issueAt,
      message_code: alert.messageCode,
      serial_number: alert.serialNumber,
      issue_time: alert.issueTime,
      message_type: alert.messageType,
      headline: alert.headline,
      threshold_reached: alert.thresholdReached,
      valid_from: alert.validFrom,
      valid_to: alert.validTo,
      active_warning: alert.activeWarning,
      warning_conditions: alert.warningConditions,
      potential_impacts: alert.potentialImpacts,
      message: alert.message,
      raw: alert.raw,
    },
  };
}

function alertFromRaw(raw: SwpcRawAlert, index: number): SwpcAlert {
  const message = String(raw.message ?? "");
  const bulletin = parseBulletin(message);
  const productId = String(raw.product_id ?? bulletin.messageCode ?? `unknown-${index + 1}`);
  const issueDatetime = typeof raw.issue_datetime === "string" ? raw.issue_datetime : undefined;
  return {
    productId,
    issueDatetime,
    issueAt: parseSwpcTime(issueDatetime ?? bulletin.issueTime),
    message,
    messageCode: bulletin.messageCode,
    serialNumber: bulletin.serialNumber,
    issueTime: bulletin.issueTime,
    messageType: bulletin.messageType,
    headline: bulletin.headline,
    thresholdReached: bulletin.thresholdReached,
    validFrom: bulletin.validFrom,
    validTo: bulletin.validTo,
    activeWarning: bulletin.activeWarning,
    warningConditions: bulletin.warningConditions,
    potentialImpacts: bulletin.potentialImpacts,
    raw,
  };
}

function alertsFromResponse(response: SwpcRawAlert[]): SwpcAlert[] {
  return response.map(alertFromRaw);
}

function matchesConfiguredFilters(config: Config, alert: SwpcAlert): boolean {
  if (config.productId && normalized(config.productId) !== normalized(alert.productId)) return false;
  if (config.messageCode && normalized(config.messageCode) !== normalized(alert.messageCode)) return false;
  if (config.severity && normalized(config.severity) !== normalized(alert.messageType)) return false;
  if (config.query) {
    const needle = config.query.toLowerCase();
    const haystack = [
      alert.productId,
      alert.issueDatetime,
      alert.issueAt,
      alert.message,
      alert.messageCode,
      alert.serialNumber,
      alert.issueTime,
      alert.messageType,
      alert.headline,
      alert.thresholdReached,
      alert.validFrom,
      alert.validTo,
      alert.activeWarning,
      alert.warningConditions,
      alert.potentialImpacts,
    ].join(" ").toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  return true;
}

function matchesFilters(config: Config, alert: SwpcAlert, params: SubjectListParams): boolean {
  if (!matchesConfiguredFilters(config, alert)) return false;
  const subject = subjectFromAlert(alert);
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

function sortAlerts(alerts: SwpcAlert[]): SwpcAlert[] {
  return [...alerts].sort((left, right) => right.issueAt.localeCompare(left.issueAt));
}

function listWindow<T>(items: T[], params: SubjectListParams, fallbackLimit: number): { items: T[]; nextCursor: string | null } {
  const offset = params.cursor ? Math.max(0, Number.parseInt(params.cursor, 10) || 0) : 0;
  const requestedLimit = params.limit && Number.isFinite(params.limit) && params.limit > 0 ? Math.trunc(params.limit) : fallbackLimit;
  const limit = Math.min(requestedLimit, fallbackLimit);
  const page = items.slice(offset, offset + limit);
  const nextOffset = offset + page.length;
  return { items: page, nextCursor: nextOffset < items.length ? String(nextOffset) : null };
}

class NoaaSwpcAlertsClient {
  constructor(private readonly config: Config) {}

  async requestJson(url: URL): Promise<SwpcRawAlert[]> {
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": `${NAME}/${VERSION} (https://github.com/launchapp-dev/${NAME})`,
      },
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`NOAA SWPC alerts API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    const parsed = JSON.parse(text) as unknown;
    if (!Array.isArray(parsed)) throw new Error("NOAA SWPC alerts API returned a non-array JSON payload");
    return parsed as SwpcRawAlert[];
  }

  async list(): Promise<SwpcAlert[]> {
    const alerts = alertsFromResponse(await this.requestJson(alertsUrl(this.config)));
    return sortAlerts(alerts.filter((alert) => matchesConfiguredFilters(this.config, alert)));
  }

  async get(id: string): Promise<SwpcAlert> {
    return parseAlertSubjectId(id);
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: NoaaSwpcAlertsClient; config: Config } | null = null;
  const runtime = (): { client: NoaaSwpcAlertsClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new NoaaSwpcAlertsClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const alerts = (await client.list()).filter((alert) => matchesFilters(config, alert, params));
      const page = listWindow(alerts, params, config.limit);
      return {
        subjects: page.items.map(subjectFromAlert),
        next_cursor: page.nextCursor,
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client } = runtime();
      return subjectFromAlert(await client.get(params.id));
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: false,
        supports_pagination: true,
        native_status_values: ["alert", "warning", "watch", "summary", "cancelled", "message"],
        status_dispatch_hints: [
          { native_status: "alert", status: "done" },
          { native_status: "warning", status: "done" },
          { native_status: "watch", status: "done" },
          { native_status: "summary", status: "done" },
          { native_status: "cancelled", status: "done" },
          { native_status: "message", status: "done" },
        ],
        custom_fields: [
          "product_id",
          "issue_datetime",
          "issue_at",
          "message_code",
          "serial_number",
          "issue_time",
          "message_type",
          "headline",
          "threshold_reached",
          "valid_from",
          "valid_to",
          "active_warning",
          "warning_conditions",
          "potential_impacts",
          "message",
          "raw",
        ],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.list();
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export {
  NoaaSwpcAlertsClient,
  alertFromRaw,
  alertSubjectId,
  alertUrl,
  alertsFromResponse,
  alertsUrl,
  labelsFromAlert,
  listWindow,
  matchesConfiguredFilters,
  matchesFilters,
  nativeStatus,
  parseAlertSubjectId,
  parseBulletin,
  parseSwpcTime,
  priorityFromAlert,
  sortAlerts,
  statusFromAlert,
  subjectFromAlert,
};

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "NOAA SWPC alerts, watches, and warnings subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "NOAA_SWPC_ALERTS_URL", description: `Optional NOAA SWPC alerts JSON URL. Defaults to ${DEFAULT_ALERTS_URL}.`, required: false },
    { name: "NOAA_SWPC_PRODUCT_ID", description: "Optional product_id filter such as K04A or K04W.", required: false },
    { name: "NOAA_SWPC_MESSAGE_CODE", description: "Optional bulletin message code filter such as ALTK04 or WARK04.", required: false },
    { name: "NOAA_SWPC_SEVERITY", description: "Optional message type filter such as alert, warning, watch, summary, cancelled, or message.", required: false },
    { name: "NOAA_SWPC_QUERY", description: "Optional local text query applied to bulletin metadata and message text.", required: false },
    { name: "NOAA_SWPC_LIMIT", description: `Optional list page size from 1 to ${MAX_LIMIT}. Defaults to ${DEFAULT_LIMIT}.`, required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
