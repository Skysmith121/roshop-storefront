import type { AuthUser, Env } from "./types";
import { json, error, id, readJson, cleanText, audit, rateLimit, assertSameOrigin, digest } from "./security";
import { hasPlatformPermission, platformAccess } from "./platform-staff";

/**
 * Human support: live, text-only, ephemeral chat between a signed-in customer and a support agent (Platform Owner for now).
 *
 * No new bindings, tables or migrations. It reuses:
 *   - the ORDER_SESSION Durable Object namespace with name prefixes:
 *       "support:<sessionId>"  one room per chat (WebSocket Hibernation, alarm-driven timeouts, deleteAll() on end)
 *       "support:queue"        a tiny list of open chats (ids, customer username, status) so agents can see who is waiting
 *   - the existing platform_settings table for one settings row (key support_live_config).
 *
 * Messages never touch D1, R2 or logs. While a chat is open they sit in the room's own transient storage (so a reconnect can
 * catch up); when the chat ends, for any reason, the room wipes all of its storage and the queue entry is removed.
 *
 * Availability is computed here, on the server, from the saved schedule and override, so it works with no admin browser open.
 * The schedule uses the Platform Owner's local time: the dashboard sends the browser's UTC offset when settings are saved.
 */

/* ---------------- settings & availability ---------------- */
const CONFIG_KEY = "support_live_config";
export interface DayWindow { on: boolean; from: string; to: string }
export interface SupportConfig {
  liveEnabled: boolean;
  days: DayWindow[];                 // index 0 = Sunday … 6 = Saturday
  awayMessage: string;
  requestsWhileAway: boolean;
  override: "auto" | "available" | "away";
  tzOffsetMin: number;               // minutes east of UTC, captured from the owner's browser (e.g. 480 for UTC+8)
}
const DEFAULT_AWAY = "Our support team is away right now. You can still send us a support request and we'll get back to you.";
export const DEFAULT_CONFIG: SupportConfig = {
  liveEnabled: false,
  days: [0, 1, 2, 3, 4, 5, 6].map(d => ({ on: d >= 1 && d <= 6, from: "09:00", to: "18:00" })),
  awayMessage: DEFAULT_AWAY,
  requestsWhileAway: true,
  override: "auto",
  tzOffsetMin: 480,
};
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

function sanitizeConfig(raw: any): SupportConfig | null {
  if (!raw || typeof raw !== "object") return null;
  if (typeof raw.liveEnabled !== "boolean" || typeof raw.requestsWhileAway !== "boolean") return null;
  if (!["auto", "available", "away"].includes(raw.override)) return null;
  if (!Array.isArray(raw.days) || raw.days.length !== 7) return null;
  const days: DayWindow[] = [];
  for (const d of raw.days) {
    if (!d || typeof d.on !== "boolean" || typeof d.from !== "string" || typeof d.to !== "string" || !HHMM.test(d.from) || !HHMM.test(d.to)) return null;
    if (d.on && d.from === d.to) return null;
    days.push({ on: d.on, from: d.from, to: d.to });
  }
  const awayMessage = cleanText(raw.awayMessage ?? "", 0, 500);
  if (awayMessage === null) return null;
  const tz = Number(raw.tzOffsetMin);
  if (!Number.isInteger(tz) || tz < -720 || tz > 840) return null;
  return { liveEnabled: raw.liveEnabled, days, awayMessage: awayMessage || DEFAULT_AWAY, requestsWhileAway: raw.requestsWhileAway, override: raw.override, tzOffsetMin: tz };
}

export async function loadConfig(env: Env): Promise<SupportConfig> {
  try {
    const r = await env.DB.prepare("SELECT value FROM platform_settings WHERE key=?").bind(CONFIG_KEY).first<{ value: string }>();
    if (!r?.value) return DEFAULT_CONFIG;
    return sanitizeConfig(JSON.parse(r.value)) ?? DEFAULT_CONFIG;
  } catch { return DEFAULT_CONFIG; }
}

/** True when the schedule says support is open right now (overnight windows such as 22:00–02:00 are supported). */
export function inSchedule(cfg: SupportConfig, now = Date.now()): boolean {
  const local = new Date(now + cfg.tzOffsetMin * 60_000);
  const day = local.getUTCDay(), m = local.getUTCHours() * 60 + local.getUTCMinutes();
  const today = cfg.days[day], prev = cfg.days[(day + 6) % 7];
  if (today?.on) {
    const f = toMin(today.from), t = toMin(today.to);
    if (f < t ? m >= f && m < t : m >= f) return true;
  }
  if (prev?.on) {
    const f = toMin(prev.from), t = toMin(prev.to);
    if (f > t && m < t) return true;
  }
  return false;
}
export function isOnline(cfg: SupportConfig, now = Date.now()): boolean {
  if (!cfg.liveEnabled) return false;
  if (cfg.override === "available") return true;
  if (cfg.override === "away") return false;
  return inSchedule(cfg, now);
}

/**
 * Support requests (tickets) are only ever held back when Live Support is switched on, the team is away AND the owner turned
 * "Allow Support Requests While Away" off. With Live Support disabled the ticket system behaves exactly as it always has.
 */
export function requestsAllowedNow(cfg: SupportConfig, live = true, now = Date.now()): boolean {
  if (!cfg.liveEnabled || cfg.requestsWhileAway) return true;
  return isOnline(cfg, now) && live;
}
/** Used by POST /api/support so the setting is enforced on the server, not only in the assistant. */
export async function supportRequestsBlocked(env: Env): Promise<{ blocked: boolean; awayMessage: string }> {
  const cfg = await loadConfig(env);
  return { blocked: !requestsAllowedNow(cfg, !!env.ORDER_SESSION), awayMessage: cfg.awayMessage };
}

/** Public: only what a customer needs. The schedule itself and the override are never exposed. */
export async function publicStatus(env: Env): Promise<Response> {
  const cfg = await loadConfig(env), online = isOnline(cfg) && !!env.ORDER_SESSION;
  return json({ online, awayMessage: online ? "" : cfg.awayMessage, requestsAllowed: requestsAllowedNow(cfg, !!env.ORDER_SESSION) }, 200, { "cache-control": "no-store" });
}

async function getSettings(env: Env): Promise<Response> {
  const cfg = await loadConfig(env);
  return json({ config: cfg, onlineNow: isOnline(cfg), inScheduleNow: inSchedule(cfg), liveAvailable: !!env.ORDER_SESSION });
}
async function saveSettings(request: Request, env: Env, user: AuthUser): Promise<Response> {
  const cfg = sanitizeConfig(await readJson(request));
  if (!cfg) return error("Check the settings: each open day needs a start and end time (HH:MM), and the away message can be up to 500 characters.");
  await env.DB.prepare("INSERT INTO platform_settings(key,value,updated_by_account_id,updated_at) VALUES(?,?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by_account_id=excluded.updated_by_account_id,updated_at=datetime('now')")
    .bind(CONFIG_KEY, JSON.stringify(cfg), user.id).run();
  await audit(env, user.id, "support.live_settings", "setting", CONFIG_KEY, "success", { liveEnabled: cfg.liveEnabled, override: cfg.override });
  return json({ ok: true, config: cfg, onlineNow: isOnline(cfg), inScheduleNow: inSchedule(cfg) });
}

/* ---------------- Worker routes ---------------- */
const SESSION_RE = /^lcs_[a-f0-9]{32}$/;
const roomStub = (env: Env, sid: string) => env.ORDER_SESSION!.get(env.ORDER_SESSION!.idFromName("support:" + sid));
const queueStub = (env: Env) => env.ORDER_SESSION!.get(env.ORDER_SESSION!.idFromName("support:queue"));
/** Agents are the Platform Owner and active Customer Support staff (live_support permission), checked against D1 on every call. */
const isAgent = async (env: Env, u: AuthUser) => u.role === "platform_owner" || !!(await platformAccess(env, u))?.perms.has("live_support");
async function agentLabel(u: AuthUser) { return "Agent " + (await digest("agent:" + u.id)).replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase(); }

/** /api/support-live/* (customers) and /api/admin/support-live/*, /api/admin/support-settings (agents). Returns null for any other path. */
export async function handleSupportLiveRoute(request: Request, env: Env, user: AuthUser, method: string, seg: string[]): Promise<Response | null> {
  const [, a, b, c, d, e] = seg, n = seg.length;
  if (a === "support-live") {
    if (method === "POST" && n === 3 && b === "sessions") return startSession(env, user);
    if (method === "GET" && n === 3 && b === "mine") return mySession(env, user);
    if (method === "GET" && n === 5 && b === "sessions" && d === "live") return openRoom(request, env, user, c, "customer");
    return error("Not found.", 404);
  }
  if (a === "admin" && (b === "support-live" || b === "support-settings")) {
    if (!await isAgent(env, user)) return error("Not found.", 404);
    if (b === "support-settings" && n === 3) {
      if (user.role !== "platform_owner") return error("Not found.", 404);   // schedule and availability are Platform Owner settings
      if (method === "GET") return getSettings(env);
      if (method === "PUT") return saveSettings(request, env, user);
      return error("Method not allowed.", 405);
    }
    if (method === "GET" && n === 4 && c === "queue") return agentQueue(env);
    if (method === "GET" && n === 6 && c === "sessions" && e === "live") return openRoom(request, env, user, d, "agent");
    return error("Not found.", 404);
  }
  return null;
}

async function startSession(env: Env, user: AuthUser): Promise<Response> {
  if (!env.ORDER_SESSION) return error("Live chat is not available right now.", 503);
  const cfg = await loadConfig(env);
  if (!isOnline(cfg)) return json({ error: "Support is away right now.", away: true, awayMessage: cfg.awayMessage, requestsAllowed: requestsAllowedNow(cfg, true) }, 409);
  const existing = await queueCall(env, "/support/queue/find", { customerId: user.id });
  if (existing?.entry?.id) return json({ ok: true, id: existing.entry.id, resumed: true });
  if (!await rateLimit(env, "livechat:" + user.id, 8, 3600)) return error("You've started several chats recently. Please wait a little and try again.", 429);
  const sid = id("lcs_");
  const res = await roomStub(env, sid).fetch("https://support/support/init", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: sid, customerId: user.id, customerName: user.username }) });
  if (!res.ok) return error("Live chat could not start. Please try again.", 503);
  return json({ ok: true, id: sid }, 201);
}
async function mySession(env: Env, user: AuthUser): Promise<Response> {
  if (!env.ORDER_SESSION) return json({ id: null });
  const r = await queueCall(env, "/support/queue/find", { customerId: user.id });
  return json({ id: r?.entry?.id ?? null });
}
async function agentQueue(env: Env): Promise<Response> {
  if (!env.ORDER_SESSION) return json({ chats: [], liveAvailable: false });
  const r = await queueCall(env, "/support/queue/list", {});
  return json({ chats: r?.list ?? [], liveAvailable: true }, 200, { "cache-control": "no-store" });
}
async function openRoom(request: Request, env: Env, user: AuthUser, sid: string, role: "customer" | "agent"): Promise<Response> {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return error("Expected a WebSocket upgrade.", 426);
  if (!assertSameOrigin(request)) return error("Invalid request origin.", 403);
  if (!env.ORDER_SESSION) return error("Live chat is not available.", 503);
  if (!SESSION_RE.test(sid || "")) return error("Chat not found.", 404);
  if (!await rateLimit(env, "livews:" + user.id, 300, 3600)) return error("Too many connections. Try again later.", 429);
  const headers: Record<string, string> = { Upgrade: "websocket", "x-sid": sid, "x-role": role, "x-account": user.id, "x-name": user.username.slice(0, 40) };
  if (role === "agent") headers["x-agent-label"] = await agentLabel(user);
  return roomStub(env, sid).fetch("https://support/support/connect", { headers });
}

/** Worker -> queue object. Never throws; returns null when the queue could not be reached. */
async function queueCall(env: Env, path: string, body: unknown): Promise<any | null> {
  try {
    const r = await queueStub(env).fetch("https://support" + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return r.ok ? await r.json<any>() : null;
  } catch { return null; }
}

/* ---------------- Durable Object side (runs inside OrderSession for names starting with "support:") ---------------- */
export const CLOSE_CHAT_ENDED = 4300;
const MSG_CAP = 60, MSG_MAX = 500, MSG_GAP_MS = 400, FRAME_MAX = 2_000;
const WAIT_MAX_MS = 15 * 60_000, IDLE_MAX_MS = 20 * 60_000, HARD_MAX_MS = 2 * 3_600_000, GRACE_MS = 2 * 60_000;

type Role = "customer" | "agent";
interface RoomMeta {
  id: string; customerId: string; customerName: string; createdAt: number; lastActivity: number;
  status: "waiting" | "active"; agentId: string | null; agentLabel: string | null; waitingSince: number;
  customerGoneAt: number | null; agentGoneAt: number | null;
}
interface Msg { id: string; from: Role; name: string; text: string; at: number; delivered: boolean }
interface SupAttachment { kind: "support"; role: Role; account: string; name: string; last: number }
interface QueueEntry { id: string; customer: string; customerId: string; createdAt: number; status: "waiting" | "active"; agent: string | null; agentId: string | null }

const META = "sup:meta", CHAT = "sup:chat", QUEUE = "sup:queue";
export const isSupportAttachment = (a: unknown): a is SupAttachment => !!a && (a as any).kind === "support";
export async function isSupportRoom(ctx: DurableObjectState) { return !!(await ctx.storage.get(META)) || !!(await ctx.storage.get(QUEUE)); }

const sendTo = (ws: WebSocket, m: unknown) => { try { ws.send(JSON.stringify(m)); } catch { /* gone */ } };
const openOf = (ctx: DurableObjectState, role?: Role) => ctx.getWebSockets(role).filter(ws => ws.readyState === WebSocket.OPEN);
function broadcast(ctx: DurableObjectState, m: unknown, role?: Role) { const s = JSON.stringify(m); for (const ws of openOf(ctx, role)) { try { ws.send(s); } catch { /* gone */ } } }

/** Entry point for /support/* requests reaching the Durable Object. */
export async function supportFetch(ctx: DurableObjectState, env: Env, request: Request): Promise<Response> {
  const p = new URL(request.url).pathname;
  if (p.startsWith("/support/queue/")) return queueFetch(ctx, request, p);
  if (p === "/support/init" && request.method === "POST") return roomInit(ctx, env, request);
  if (p === "/support/connect") return roomConnect(ctx, env, request);
  return new Response("Not found", { status: 404 });
}

/* ---- queue object ---- */
async function queueFetch(ctx: DurableObjectState, request: Request, p: string): Promise<Response> {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  let b: any = {}; try { b = await request.json(); } catch { b = {}; }
  const now = Date.now();
  let q = (await ctx.storage.get<Record<string, QueueEntry>>(QUEUE)) || {};
  // Anything older than the hard limit cannot still be open; drop it so the list never grows.
  let dirty = false;
  for (const [k, v] of Object.entries(q)) if (now - v.createdAt > HARD_MAX_MS + GRACE_MS) { delete q[k]; dirty = true; }
  if (p === "/support/queue/put" && typeof b?.id === "string") { q[b.id] = { id: b.id, customer: String(b.customer || ""), customerId: String(b.customerId || ""), createdAt: Number(b.createdAt) || now, status: b.status === "active" ? "active" : "waiting", agent: b.agent ?? null, agentId: b.agentId ?? null }; dirty = true; }
  else if (p === "/support/queue/del" && typeof b?.id === "string") { if (q[b.id]) { delete q[b.id]; dirty = true; } }
  if (dirty) { if (Object.keys(q).length) await ctx.storage.put(QUEUE, q); else { await ctx.storage.deleteAll(); q = {}; } }
  if (p === "/support/queue/find") { const entry = Object.values(q).find(e => e.customerId === b?.customerId) || null; return Response.json({ entry }); }
  if (p === "/support/queue/list") return Response.json({ list: Object.values(q).sort((x, y) => x.createdAt - y.createdAt).map(e => ({ id: e.id, customer: e.customer, createdAt: e.createdAt, status: e.status, agent: e.agent })) });
  return Response.json({ ok: true });
}
async function toQueue(env: Env, path: string, body: unknown) {
  try { const r = await queueStub(env).fetch("https://support" + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); await r.body?.cancel(); }
  catch (e) { console.error("Support queue update skipped", String(e).slice(0, 120)); }
}
const queueEntry = (m: RoomMeta) => ({ id: m.id, customer: m.customerName, customerId: m.customerId, createdAt: m.createdAt, status: m.status, agent: m.agentLabel, agentId: m.agentId });

/* ---- chat room ---- */
async function roomInit(ctx: DurableObjectState, env: Env, request: Request): Promise<Response> {
  let b: any; try { b = await request.json(); } catch { return new Response("Bad request", { status: 400 }); }
  if (!SESSION_RE.test(b?.id || "") || typeof b.customerId !== "string") return new Response("Bad request", { status: 400 });
  if (await ctx.storage.get(META)) return new Response("Conflict", { status: 409 });
  const now = Date.now();
  const meta: RoomMeta = { id: b.id, customerId: b.customerId, customerName: String(b.customerName || "Customer").slice(0, 40), createdAt: now, lastActivity: now,
    status: "waiting", agentId: null, agentLabel: null, waitingSince: now, customerGoneAt: now, agentGoneAt: null };
  await ctx.storage.put(META, meta);
  await schedule(ctx, meta);
  await toQueue(env, "/support/queue/put", queueEntry(meta));
  return new Response(null, { status: 204 });
}

async function roomConnect(ctx: DurableObjectState, env: Env, request: Request): Promise<Response> {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("Expected WebSocket", { status: 426 });
  const role: Role | null = request.headers.get("x-role") === "agent" ? "agent" : request.headers.get("x-role") === "customer" ? "customer" : null;
  const account = request.headers.get("x-account") || "", name = (request.headers.get("x-name") || "").slice(0, 40);
  const meta = await ctx.storage.get<RoomMeta>(META);
  const pair = new WebSocketPair(), client = pair[0], server = pair[1];
  const reject = (reason: string, text: string) => { ctx.acceptWebSocket(server, ["rejected"]); server.serializeAttachment({ kind: "support", role: null }); sendTo(server, { t: "ended", reason, text }); server.close(CLOSE_CHAT_ENDED, reason); return new Response(null, { status: 101, webSocket: client }); };
  if (!role || !account) return new Response("Forbidden", { status: 403 });
  if (!meta) { await toQueue(env, "/support/queue/del", { id: request.headers.get("x-sid") || "" }); return reject("gone", "This chat has ended."); }   // never leave a stale queue entry behind
  if (meta.id !== request.headers.get("x-sid")) return reject("gone", "This chat has ended.");
  if (role === "customer" && meta.customerId !== account) return new Response("Not found", { status: 404 });
  const now = Date.now();
  let label = name;
  if (role === "agent") {
    if (meta.agentId && meta.agentId !== account && openOf(ctx, "agent").length) return reject("taken", "Another agent is already handling this chat.");
    label = (request.headers.get("x-agent-label") || "Agent").slice(0, 20);
    const joining = meta.agentId !== account || meta.status !== "active";
    meta.agentId = account; meta.agentLabel = label; meta.status = "active"; meta.agentGoneAt = null;
    if (joining) { meta.lastActivity = now; broadcast(ctx, { t: "notice", kind: "joined", text: `RoShop Support · ${label} joined the chat.` }); }
    await toQueue(env, "/support/queue/put", queueEntry(meta));
  } else {
    meta.customerGoneAt = null;
  }
  await ctx.storage.put(META, meta);
  ctx.acceptWebSocket(server, [role]);
  server.serializeAttachment({ kind: "support", role, account, name: label, last: 0 } satisfies SupAttachment);
  // Anything the other side sent while this side was away is delivered now.
  const chat = (await ctx.storage.get<Msg[]>(CHAT)) || [];
  const other: Role = role === "agent" ? "customer" : "agent";
  const nowDelivered = chat.filter(m => m.from === other && !m.delivered);
  if (nowDelivered.length) { for (const m of nowDelivered) m.delivered = true; await ctx.storage.put(CHAT, chat); broadcast(ctx, { t: "delivered", ids: nowDelivered.map(m => m.id) }, other); }
  sendTo(server, stateMsg(meta, role));
  sendTo(server, { t: "history", list: chat });
  broadcast(ctx, presenceMsg(ctx, meta));
  broadcastState(ctx, meta, server);
  await schedule(ctx, meta);
  return new Response(null, { status: 101, webSocket: client });
}

const stateMsg = (m: RoomMeta, role: Role) => ({ t: "state", you: role, status: m.status, agent: m.agentLabel, customer: role === "agent" ? m.customerName : null, createdAt: m.createdAt, waitingSince: m.waitingSince });
function broadcastState(ctx: DurableObjectState, m: RoomMeta, except?: WebSocket) {
  for (const ws of openOf(ctx)) { if (ws === except) continue; const a = ws.deserializeAttachment() as SupAttachment | null; if (a?.role) sendTo(ws, stateMsg(m, a.role)); }
}
function presenceMsg(ctx: DurableObjectState, m: RoomMeta) { return { t: "presence", customer: openOf(ctx, "customer").length > 0, agent: openOf(ctx, "agent").length > 0 && !!m.agentId }; }

export async function supportMessage(ctx: DurableObjectState, env: Env, ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
  if (typeof message !== "string" || message.length > FRAME_MAX) return;
  let msg: any; try { msg = JSON.parse(message); } catch { return; }
  const a = ws.deserializeAttachment() as SupAttachment | null;
  if (!isSupportAttachment(a) || !a.role) { ws.close(1008, "Unauthorized"); return; }
  const meta = await ctx.storage.get<RoomMeta>(META);
  if (!meta) { sendTo(ws, { t: "ended", reason: "gone", text: "This chat has ended." }); ws.close(CLOSE_CHAT_ENDED, "gone"); return; }
  if (a.role === "agent" && meta.agentId !== a.account) { ws.close(CLOSE_CHAT_ENDED, "taken"); return; }
  if (a.role === "agent" && !(await agentStillAllowed(env, a.account))) return releaseAgent(ctx, env, meta, ws);   // access disabled or removed while chatting
  if (msg?.t === "end") return endRoom(ctx, env, a.role === "agent" ? "agent_ended" : "customer_ended");
  if (msg?.t !== "msg") return;
  const cid = typeof msg.cid === "string" ? msg.cid.slice(0, 24) : "";
  const text = typeof msg.text === "string" ? msg.text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, MSG_MAX) : "";
  if (!text) return;
  const now = Date.now();
  if (now - a.last < MSG_GAP_MS) { sendTo(ws, { t: "nack", cid, text: "You're sending messages too quickly." }); return; }
  if (a.role === "customer" && meta.status !== "active") { sendTo(ws, { t: "nack", cid, text: "Please wait for an agent to join before sending messages." }); return; }
  ws.serializeAttachment({ ...a, last: now } satisfies SupAttachment);
  const other: Role = a.role === "agent" ? "customer" : "agent";
  const delivered = openOf(ctx, other).length > 0;
  const m: Msg = { id: crypto.randomUUID().replaceAll("-", "").slice(0, 12), from: a.role, name: a.role === "agent" ? (meta.agentLabel || "Agent") : meta.customerName, text, at: now, delivered };
  const chat = ((await ctx.storage.get<Msg[]>(CHAT)) || []).concat(m).slice(-MSG_CAP);
  meta.lastActivity = now;
  await ctx.storage.put({ [CHAT]: chat, [META]: meta });
  for (const s of openOf(ctx)) { if (s === ws) continue; sendTo(s, { t: "msg", m }); }
  sendTo(ws, { t: "ack", cid, m });
  await schedule(ctx, meta);
}

export async function supportClose(ctx: DurableObjectState, env: Env, ws: WebSocket, code: number): Promise<void> {
  try { ws.close(code === 1005 || code === 1006 ? 1000 : code, "Bye"); } catch { /* already closed */ }
  const a = ws.deserializeAttachment() as SupAttachment | null;
  const meta = await ctx.storage.get<RoomMeta>(META);
  if (!meta || !isSupportAttachment(a) || !a.role) return;
  const stillThere = openOf(ctx, a.role).filter(s => s !== ws).length > 0;
  if (stillThere) return;
  const now = Date.now();
  if (a.role === "customer") meta.customerGoneAt = now;
  else if (meta.agentId === a.account) { meta.agentGoneAt = now; broadcast(ctx, { t: "notice", kind: "agent_away", text: "The agent's connection dropped. Hang on while they reconnect…" }, "customer"); }
  await ctx.storage.put(META, meta);
  const rest = openOf(ctx).filter(s => s !== ws), p = JSON.stringify({ t: "presence", customer: rest.some(s => (s.deserializeAttachment() as SupAttachment)?.role === "customer"), agent: rest.some(s => (s.deserializeAttachment() as SupAttachment)?.role === "agent") });
  for (const s of rest) { try { s.send(p); } catch { /* gone */ } }
  await schedule(ctx, meta);
}

/** The Platform Owner or a Customer Support agent whose access is still active. */
async function agentStillAllowed(env: Env, accountId: string) { return hasPlatformPermission(env, accountId, "live_support"); }
/** Access was revoked mid-chat: the agent is disconnected and the customer goes back into the queue (nothing is kept). */
async function releaseAgent(ctx: DurableObjectState, env: Env, m: RoomMeta, ws: WebSocket) {
  try { sendTo(ws, { t: "ended", reason: "revoked", text: "Your support access is no longer active." }); ws.close(CLOSE_CHAT_ENDED, "revoked"); } catch { /* already closed */ }
  const now = Date.now();
  m.status = "waiting"; m.agentId = null; m.agentLabel = null; m.agentGoneAt = null; m.waitingSince = now; m.lastActivity = now;
  await ctx.storage.put(META, m);
  broadcast(ctx, { t: "notice", kind: "requeued", text: "The agent was disconnected. You're back in the queue for the next available agent." }, "customer");
  broadcastState(ctx, m);
  await toQueue(env, "/support/queue/put", queueEntry(m));
  await schedule(ctx, m);
}

/** One alarm covers every timeout: no agent, idle, hard limit, a side that disconnected and never came back. */
async function schedule(ctx: DurableObjectState, m: RoomMeta) {
  const due = [m.createdAt + HARD_MAX_MS, m.lastActivity + IDLE_MAX_MS];
  if (m.status === "waiting") due.push(m.waitingSince + WAIT_MAX_MS);
  if (m.customerGoneAt) due.push(m.customerGoneAt + GRACE_MS);
  if (m.agentGoneAt && m.status === "active") due.push(m.agentGoneAt + GRACE_MS);
  const at = Math.min(...due);
  if ((await ctx.storage.getAlarm()) !== at) await ctx.storage.setAlarm(at);
}

export async function supportAlarm(ctx: DurableObjectState, env: Env): Promise<void> {
  const m = await ctx.storage.get<RoomMeta>(META);
  if (!m) { await ctx.storage.deleteAlarm(); return; }            // the queue object never sets alarms; nothing to do
  const now = Date.now();
  if (now >= m.createdAt + HARD_MAX_MS) return endRoom(ctx, env, "time_limit");
  if (now >= m.lastActivity + IDLE_MAX_MS) return endRoom(ctx, env, "idle");
  if (m.customerGoneAt && now >= m.customerGoneAt + GRACE_MS) return endRoom(ctx, env, "customer_left");
  if (m.status === "waiting" && now >= m.waitingSince + WAIT_MAX_MS) return endRoom(ctx, env, "no_agent");
  if (m.status === "active" && m.agentGoneAt && now >= m.agentGoneAt + GRACE_MS) {
    // The agent never came back: the customer goes back into the queue instead of losing the chat.
    m.status = "waiting"; m.agentId = null; m.agentLabel = null; m.agentGoneAt = null; m.waitingSince = now; m.lastActivity = now;
    await ctx.storage.put(META, m);
    for (const ws of openOf(ctx, "agent")) { try { ws.close(CLOSE_CHAT_ENDED, "released"); } catch { /* gone */ } }
    broadcast(ctx, { t: "notice", kind: "requeued", text: "The agent was disconnected. You're back in the queue for the next available agent." }, "customer");
    broadcastState(ctx, m);
    await toQueue(env, "/support/queue/put", queueEntry(m));
  }
  await schedule(ctx, m);
}

const END_TEXT: Record<string, string> = {
  customer_ended: "The customer ended the chat.", agent_ended: "The agent ended the chat.", no_agent: "No agent was able to join in time.",
  idle: "The chat ended after a period of inactivity.", time_limit: "The chat reached its time limit.", customer_left: "The customer disconnected.",
};
/** Clean end: everyone is told, sockets close, the queue entry goes, and the room keeps nothing. */
async function endRoom(ctx: DurableObjectState, env: Env, reason: string) {
  const m = await ctx.storage.get<RoomMeta>(META);
  broadcast(ctx, { t: "ended", reason, text: END_TEXT[reason] || "The chat has ended." });
  for (const ws of ctx.getWebSockets()) { try { ws.close(CLOSE_CHAT_ENDED, reason); } catch { /* gone */ } }
  await ctx.storage.deleteAlarm();
  await ctx.storage.deleteAll();
  if (m) await toQueue(env, "/support/queue/del", { id: m.id });
}
