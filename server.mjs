import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const APP_FILE = resolve(ROOT, "new theme rafiq.html");
const STATE_FILE = resolve(process.env.REMINDER_STATE_FILE || resolve(ROOT, ".data/reminders.json"));
const TIME_ZONE = process.env.REMINDER_TIME_ZONE || "Asia/Kolkata";
const SEND_HOUR = Number(process.env.REMINDER_SEND_HOUR || 9);
const POLL_INTERVAL = 60_000;
const MAX_BODY_BYTES = 256_000;

const emptyState = () => ({ month: null, syncedAt: null, recipients: [], sent: {}, campaigns: {} });
let state = emptyState();
let writeQueue = Promise.resolve();
let sendInProgress = false;

export function getZonedParts(date = new Date(), timeZone = TIME_ZONE) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date).filter(part => part.type !== "literal").map(part => [part.type, part.value]));
  return {
    month: `${parts.year}-${parts.month}`,
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute)
  };
}

export function isReminderWindow(parts, hour = SEND_HOUR) {
  return parts.day >= 8 && parts.hour >= hour;
}

export function normalizeRecipients(items) {
  if (!Array.isArray(items) || items.length > 500) throw new Error("Recipients must be an array of at most 500 players");
  return items.filter(item => item && item.optedIn === true && Number(item.due) > 0)
    .map(item => ({
      id: String(item.id || "").slice(0, 100),
      name: String(item.name || "Player").replace(/[<>]/g, "").slice(0, 100),
      phone: String(item.phone || "").replace(/\D/g, ""),
      due: Math.round(Number(item.due)),
      optedIn: true
    }))
    .filter(item => item.id && item.phone.length >= 8 && item.phone.length <= 15 && item.due > 0);
}

export function buildTemplatePayload(recipient, month, templateName, language) {
  const [year, monthNumber] = month.split("-").map(Number);
  const monthLabel = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(Date.UTC(year, monthNumber - 1, 1)));
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: recipient.phone,
    type: "template",
    template: {
      name: templateName,
      language: { code: language },
      components: [{
        type: "body",
        parameters: [
          { type: "text", text: recipient.name },
          { type: "text", text: `₹${recipient.due.toLocaleString("en-IN")}` },
          { type: "text", text: monthLabel }
        ]
      }]
    }
  };
}

function readyConfig() {
  return {
    sync: !!process.env.SYNC_TOKEN,
    whatsapp: !!(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_TEMPLATE_NAME && process.env.WHATSAPP_TEMPLATE_LANGUAGE && process.env.WHATSAPP_GRAPH_VERSION)
  };
}

async function loadState() {
  try {
    const stored = JSON.parse(await readFile(STATE_FILE, "utf8"));
    state = {
      ...emptyState(),
      ...stored,
      recipients: Array.isArray(stored.recipients) ? stored.recipients : [],
      sent: stored.sent && typeof stored.sent === "object" ? stored.sent : {},
      campaigns: stored.campaigns && typeof stored.campaigns === "object" ? stored.campaigns : {}
    };
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function persistState() {
  const snapshot = JSON.stringify(state, null, 2);
  writeQueue = writeQueue.then(async () => {
    await mkdir(dirname(STATE_FILE), { recursive: true });
    const tempFile = `${STATE_FILE}.tmp`;
    await writeFile(tempFile, snapshot, { mode: 0o600 });
    await rename(tempFile, STATE_FILE);
  });
  return writeQueue;
}

function authorized(request) {
  const expected = process.env.SYNC_TOKEN || "";
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.authorization || "");
  if (!expected || !match) return false;
  const supplied = Buffer.from(match[1]);
  const configured = Buffer.from(expected);
  return supplied.length === configured.length && timingSafeEqual(supplied, configured);
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error("Request body too large"), { statusCode: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("Invalid JSON"), { statusCode: 400 });
  }
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  response.end(JSON.stringify(payload));
}

async function sendWhatsAppMessage(recipient, month) {
  const version = process.env.WHATSAPP_GRAPH_VERSION;
  if (!/^v\d+\.\d+$/.test(version || "")) throw new Error("WHATSAPP_GRAPH_VERSION must look like v25.0");
  const url = `https://graph.facebook.com/${version}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
      "content-type": "application/json"
    },
    body: JSON.stringify(buildTemplatePayload(recipient, month, process.env.WHATSAPP_TEMPLATE_NAME, process.env.WHATSAPP_TEMPLATE_LANGUAGE)),
    signal: AbortSignal.timeout(30_000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = result.error?.message || `WhatsApp API returned HTTP ${response.status}`;
    throw new Error(detail.slice(0, 300));
  }
  return result.messages?.[0]?.id || null;
}

async function runScheduledSend(now = new Date()) {
  if (sendInProgress || !readyConfig().whatsapp) return;
  const local = getZonedParts(now);
  let campaign = state.campaigns[local.month];
  if (!campaign) {
    if (!isReminderWindow(local) || state.month !== local.month) return;
    campaign = { status: "sending", startedAt: new Date().toISOString(), recipients: [...state.recipients] };
    state.campaigns[local.month] = campaign;
    await persistState();
  }
  if (campaign.status === "completed") return;
  const month = local.month;
  sendInProgress = true;
  try {
    for (const recipient of campaign.recipients) {
      if (!recipient.optedIn || !(recipient.due > 0)) continue;
      let previous = state.sent[month]?.[recipient.id];
      if (previous?.status === "sending") {
        const startedAt = Date.parse(previous.at || "");
        if (!Number.isFinite(startedAt) || Date.now() - startedAt < 30 * 60_000) continue;
        previous = state.sent[month][recipient.id] = { status: "unknown", attempts: previous.attempts || 1, at: previous.at, error: "Delivery result unknown; check WhatsApp Manager before retrying" };
        await persistState();
      }
      if (previous?.status === "sent" || previous?.status === "unknown" || (previous?.attempts || 0) >= 3 || (previous?.nextAttemptAt || 0) > Date.now()) continue;

      state.sent[month] ||= {};
      const attempts = (previous?.attempts || 0) + 1;
      state.sent[month][recipient.id] = { status: "sending", attempts, at: new Date().toISOString() };
      await persistState();
      try {
        const messageId = await sendWhatsAppMessage(recipient, month);
        state.sent[month][recipient.id] = { status: "sent", attempts, at: new Date().toISOString(), messageId };
      } catch (error) {
        const delay = Math.min(24 * 60 * 60_000, 15 * 60_000 * (2 ** (attempts - 1)));
        state.sent[month][recipient.id] = { status: "failed", attempts, nextAttemptAt: Date.now() + delay, at: new Date().toISOString(), error: error.message };
        console.error(`WhatsApp send failed for recipient ${recipient.id}: ${error.message}`);
      }
      await persistState();
    }
    const finished = campaign.recipients.every(recipient => {
      const result = state.sent[month]?.[recipient.id];
      return result?.status === "sent" || result?.status === "unknown" || (result?.status === "failed" && result.attempts >= 3);
    });
    if (finished) {
      campaign.recipientCount = campaign.recipients.length;
      campaign.recipients = [];
      campaign.status = "completed";
      campaign.completedAt = new Date().toISOString();
      if (state.month === month) state.recipients = [];
      await persistState();
    }
  } finally {
    sendInProgress = false;
  }
}

function validateMonth(value) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value || "")) return false;
  const [year, month] = value.split("-").map(Number);
  return year >= 2020 && year <= 9999 && month >= 1 && month <= 12;
}

async function handleRequest(request, response) {
  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  if (url.pathname === "/healthz" && request.method === "GET") {
    return sendJson(response, 200, { ok: true, configured: readyConfig(), timezone: TIME_ZONE, sendHour: SEND_HOUR });
  }

  if (url.pathname === "/api/reminders/sync" && request.method === "POST") {
    if (process.env.NODE_ENV === "production" && request.headers["x-forwarded-proto"] !== "https") {
      return sendJson(response, 400, { error: "HTTPS is required" });
    }
    if (!authorized(request)) return sendJson(response, 401, { error: "Invalid sync token" });
    if (!readyConfig().whatsapp) return sendJson(response, 503, { error: "WhatsApp API environment is incomplete" });
    const payload = await readJson(request);
    if (!validateMonth(payload.month)) return sendJson(response, 400, { error: "Invalid month" });
    const recipients = normalizeRecipients(payload.recipients);
    state.month = payload.month;
    state.recipients = state.campaigns[payload.month]?.status === "completed" ? [] : recipients;
    state.syncedAt = new Date().toISOString();
    await persistState();
    const sentCount = Object.values(state.sent[payload.month] || {}).filter(item => item.status === "sent").length;
    return sendJson(response, 200, { ok: true, month: state.month, eligible: recipients.length, alreadySent: sentCount });
  }

  if (url.pathname === "/api/reminders/status" && request.method === "GET") {
    if (!authorized(request)) return sendJson(response, 401, { error: "Invalid sync token" });
    return sendJson(response, 200, {
      month: state.month,
      syncedAt: state.syncedAt,
      eligible: state.recipients.length,
      sent: Object.values(state.sent[state.month] || {}).filter(item => item.status === "sent").length,
      configured: readyConfig()
    });
  }

  if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/new%20theme%20rafiq.html" || url.pathname === "/new theme rafiq.html")) {
    const html = await readFile(APP_FILE);
    response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", "x-content-type-options": "nosniff" });
    return response.end(html);
  }
  sendJson(response, 404, { error: "Not found" });
}

export async function startServer() {
  await loadState();
  const server = createServer((request, response) => {
    handleRequest(request, response).catch(error => {
      console.error(`Request failed: ${error.message}`);
      if (!response.headersSent) sendJson(response, error.statusCode || 500, { error: error.statusCode ? error.message : "Internal server error" });
      else response.destroy();
    });
  });
  const port = Number(process.env.PORT || 3000);
  server.listen(port, "0.0.0.0", () => console.log(`Feathers reminder service listening on ${port}; timezone ${TIME_ZONE}`));
  setInterval(() => runScheduledSend().catch(error => console.error(`Scheduled reminder check failed: ${error.message}`)), POLL_INTERVAL).unref();
  return server;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  startServer().catch(error => {
    console.error(`Service startup failed: ${error.message}`);
    process.exitCode = 1;
  });
}
