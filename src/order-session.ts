import { DurableObject } from "cloudflare:workers";
import type { AuthUser, Env } from "./types";
import { json, error, id, rateLimit, activeBucket, assertSameOrigin } from "./security";
import { hasPermission } from "./staff";
import { qrInfo } from "./paymentQr";
import { loadOrder, viewerRole, type OrderRole } from "./roblox-gifting/order-access";
import { supportFetch, supportMessage, supportClose, supportAlarm, isSupportAttachment, isSupportRoom } from "./support-live";

/**
 * Dedicated order session (buyer + shop), live through one Durable Object per order (idFromName(orderId)).
 *
 * Durable order state lives in D1 only, using existing columns (no schema change):
 *   ownerCompleted = orders.completed_at IS NOT NULL while status is 'processing' (set by the shop's "Completed / Delivered"), or status 'completed'
 *   buyerReceived  = status 'completed' (only reachable by the buyer's "Order received" after ownerCompleted; see orders.ts)
 * An order stays open until both are true, or it is cancelled / rejected / refunded. Nothing closes it on a timer.
 *
 * The Durable Object holds only temporary session state (meta, last snapshot, ephemeral chat). It:
 *   - uses WebSocket Hibernation, so with no viewers it holds zero connections and sleeps;
 *   - reads D1 only when a viewer opens the session or after an explicit buyer / shop mutation;
 *   - keeps chat in its own transient storage (max CHAT_CAP short messages), never in D1, R2 or logs, and drops it when the last viewer leaves;
 *   - schedules one alarm at createdAt + 1 hour (moved to upload + 1 hour when a delivery proof is added) that deletes delivery proofs
 *     from R2 and D1, tells connected viewers, closes their sockets and wipes all of its storage with ctx.storage.deleteAll().
 *
 * Routes (signed in; buyer, shop owner, staff with orders_view):
 *   GET /api/orders/:id/session   order snapshot from D1 (role-aware)
 *   GET /api/orders/:id/live      WebSocket upgrade into the order's Durable Object
 */

export const SESSION_TTL_MS = 3_600_000;
const CHAT_CAP = 40, CHAT_MAX_CHARS = 500, CHAT_MIN_GAP_MS = 600, FRAME_MAX = 2_000;
const ORDER_ID_RE = /^ord_[A-Za-z0-9]{8,64}$/;
const CLOSED = ["completed", "cancelled", "rejected", "refunded"];
const PAYING = ["pending", "awaiting_payment", "payment_review"];
export const CLOSE_ORDER_CLOSED = 4100, CLOSE_SESSION_EXPIRED = 4200;

const ts = (s: unknown): number => {
  if (typeof s !== "string" || !s) return 0;
  const v = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s.replace(" ", "T") : s.replace(" ", "T") + "Z");
  return Number.isFinite(v) ? v : 0;
};
export const isClosedStatus = (s: unknown) => typeof s === "string" && CLOSED.includes(s);

/* ---------- delivery proof expiry (shared by the Worker routes and the Durable Object) ---------- */
type ProofRow = { id: string; object_key: string; mime_type: string; size_bytes: number; created_at: string };

/** Deletes delivery proofs of an order from R2 and D1. `all` removes every one; otherwise only those at or past created_at + 1 hour. */
export async function deleteDeliveryProofs(env: Env, orderId: string, all: boolean): Promise<number> {
  let rows: ProofRow[] = [];
  try { rows = (await env.DB.prepare("SELECT id,object_key,mime_type,size_bytes,created_at FROM order_delivery_proofs WHERE order_id=?").bind(orderId).all<ProofRow>()).results; }
  catch { return 0; }
  const now = Date.now(), doomed = all ? rows : rows.filter(p => now >= ts(p.created_at) + SESSION_TTL_MS);
  for (const p of doomed) {
    let gone = false;
    if (env.PAYMENT_PROOFS) { try { await env.PAYMENT_PROOFS.delete(p.object_key); gone = true; } catch { gone = false; } }
    const stmts = [env.DB.prepare("DELETE FROM order_delivery_proofs WHERE id=?").bind(p.id)];
    if (!gone) stmts.unshift(env.DB.prepare("INSERT INTO object_cleanup(id,bucket,object_key) SELECT ?,'proofs',? WHERE NOT EXISTS (SELECT 1 FROM object_cleanup WHERE object_key=?)").bind(id("clr_"), p.object_key, p.object_key));
    try { await env.DB.batch(stmts); } catch (e) { console.error("Delivery proof cleanup deferred", String(e).slice(0, 160)); }
  }
  return doomed.length;
}

/** Live delivery proofs: anything expired is cleaned up on read and never returned. */
async function liveDeliveryProofs(env: Env, orderId: string) {
  let rows: ProofRow[] = [];
  try { rows = (await env.DB.prepare("SELECT id,object_key,mime_type,size_bytes,created_at FROM order_delivery_proofs WHERE order_id=? ORDER BY created_at").bind(orderId).all<ProofRow>()).results; }
  catch { return []; }
  const now = Date.now();
  if (rows.some(p => now >= ts(p.created_at) + SESSION_TTL_MS)) await deleteDeliveryProofs(env, orderId, false);
  return rows.filter(p => now < ts(p.created_at) + SESSION_TTL_MS)
    .map(p => ({ id: p.id, mimeType: p.mime_type, sizeBytes: p.size_bytes, createdAt: ts(p.created_at), expiresAt: ts(p.created_at) + SESSION_TTL_MS }));
}

async function serviceDetails(env: Env, orderId: string): Promise<{ service_type: string; requires_price_confirmation: number } | null> {
  try { return await env.DB.prepare("SELECT service_type,requires_price_confirmation FROM order_service_details WHERE order_id=?").bind(orderId).first<any>(); }
  catch { return null; }
}

/** The part of an order both sides see live. Read from D1; it is what the Durable Object pushes. */
export interface LiveState {
  orderId: string; status: string; paymentStatus: string; ownerCompleted: boolean; buyerReceived: boolean; closed: boolean;
  awaitingPrice: boolean; totalMinor: number; paymentProofCount: number;
  deliveryProofs: { id: string; mimeType: string; sizeBytes: number; createdAt: number; expiresAt: number }[];
}

export async function readLiveState(env: Env, orderId: string): Promise<LiveState | null> {
  const o = await env.DB.prepare("SELECT * FROM orders WHERE id=?").bind(orderId).first<any>();
  if (!o) return null;
  const [svc, pay, proofs] = await Promise.all([
    serviceDetails(env, orderId),
    env.DB.prepare("SELECT COUNT(*) AS n FROM payment_proofs WHERE order_id=? AND deletion_status='active'").bind(orderId).first<{ n: number }>(),
    liveDeliveryProofs(env, orderId),
  ]);
  const status = String(o.status);
  const ownerCompleted = status === "completed" || (status === "processing" && !!o.completed_at);
  const finalPrice = typeof o.confirmed_final_price === "number" ? o.confirmed_final_price : null;
  return {
    orderId, status, paymentStatus: String(o.payment_status), ownerCompleted, buyerReceived: status === "completed", closed: isClosedStatus(status),
    awaitingPrice: !!svc?.requires_price_confirmation && finalPrice === null, totalMinor: finalPrice ?? o.total_minor,
    paymentProofCount: pay?.n ?? 0, deliveryProofs: isClosedStatus(status) ? [] : proofs,
  };
}

/* ---------- Worker routes ---------- */
export async function handleOrderSessionRoute(request: Request, env: Env, user: AuthUser, method: string, seg: string[]): Promise<Response | null> {
  if (seg[0] !== "api" || seg[1] !== "orders" || seg.length !== 4) return null;
  if (seg[3] !== "session" && seg[3] !== "live") return null;
  if (method !== "GET") return error("Method not allowed.", 405);
  const orderId = seg[2];
  if (!ORDER_ID_RE.test(orderId)) return error("Order not found.", 404);
  return seg[3] === "session" ? sessionSnapshot(env, user, orderId) : openLive(request, env, user, orderId);
}

async function sessionSnapshot(env: Env, user: AuthUser, orderId: string): Promise<Response> {
  const base = await loadOrder(env, orderId);
  const role = base ? await viewerRole(env, user, base) : null;
  if (!base || !role) return error("Order not found.", 404);
  const o = await env.DB.prepare(`SELECT o.*,s.name AS shop_name,s.uid AS shop_uid,s.payment_instructions,s.proof_required,a.username AS customer_username
    FROM orders o JOIN shops s ON s.id=o.shop_id JOIN accounts a ON a.id=o.customer_account_id WHERE o.id=?`).bind(orderId).first<any>();
  if (!o) return error("Order not found.", 404);
  const [live, items, proofs, bucket, svc] = await Promise.all([
    readLiveState(env, orderId),
    env.DB.prepare("SELECT product_name_snapshot AS name,unit_price_minor,quantity,line_total_minor FROM order_items WHERE order_id=?").bind(orderId).all<any>(),
    env.DB.prepare("SELECT id,mime_type,size_bytes,created_at FROM payment_proofs WHERE order_id=? AND deletion_status='active' ORDER BY created_at").bind(orderId).all<any>(),
    activeBucket(env, "proofs"),
    serviceDetails(env, orderId),
  ]);
  if (!live) return error("Order not found.", 404);
  const isOwner = base.owner_account_id === user.id;
  const can = role === "shop"
    ? { update: isOwner || (base.shop_status === "active" && await hasPermission(env, user.id, base.shop_id, "orders_update")),
        refund: isOwner || (base.shop_status === "active" && await hasPermission(env, user.id, base.shop_id, "orders_refund")) }
    : { update: false, refund: false };
  let breakdown: unknown = [];
  try { breakdown = JSON.parse(o.discount_breakdown || "[]"); } catch { breakdown = []; }
  const showPayment = role === "buyer" && PAYING.includes(live.status) && !live.awaitingPrice;
  return json({
    role, me: user.username, ...live,
    reference: o.reference, currency: o.currency, createdAt: ts(o.created_at), updatedAt: ts(o.updated_at),
    subtotalMinor: o.subtotal_minor, discountMinor: o.discount_minor, breakdown,
    shop: { name: o.shop_name, uid: o.shop_uid }, customer: role === "shop" ? o.customer_username : null,
    service: svc?.service_type ?? null,
    recipient: o.recipient_username ? { username: o.recipient_username, displayName: o.recipient_display_name ?? null } : null,
    items: items.results,
    payment: {
      instructions: showPayment ? (o.payment_instructions || "") : null,
      qr: showPayment ? await qrInfo(env, o.shop_id) : null,
      proofRequired: !!o.proof_required, proofsEnabled: !!bucket,
      proofs: proofs.results.map((p: any) => ({ id: p.id, mimeType: p.mime_type, sizeBytes: p.size_bytes, createdAt: ts(p.created_at) })),
    },
    can, liveEnabled: !!env.ORDER_SESSION && !live.closed, sessionTtlMs: SESSION_TTL_MS,
  });
}

async function openLive(request: Request, env: Env, user: AuthUser, orderId: string): Promise<Response> {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return error("Expected a WebSocket upgrade.", 426);
  if (!assertSameOrigin(request)) return error("Invalid request origin.", 403);
  if (!env.ORDER_SESSION) return error("Live order sessions are not available.", 503);
  const o = await loadOrder(env, orderId);
  const role: OrderRole | null = o ? await viewerRole(env, user, o) : null;
  if (!o || !role) return error("Order not found.", 404);
  if (isClosedStatus(o.status)) return error("This order is closed.", 409);
  if (!await rateLimit(env, "live:" + user.id, 240, 3600)) return error("Too many connections. Try again later.", 429);
  const stub = env.ORDER_SESSION.get(env.ORDER_SESSION.idFromName(orderId));
  return stub.fetch("https://order-session/connect", { headers: { Upgrade: "websocket", "x-order-id": orderId, "x-role": role, "x-name": user.username } });
}

/** Called after a buyer / shop mutation on an order: the Durable Object re-reads D1 and pushes the result to connected viewers. Never throws. */
export async function pushOrderSession(env: Env, orderId: string, opts: { proofAdded?: boolean } = {}): Promise<void> {
  if (!env.ORDER_SESSION || typeof orderId !== "string" || !ORDER_ID_RE.test(orderId)) return;
  try {
    const stub = env.ORDER_SESSION.get(env.ORDER_SESSION.idFromName(orderId));
    const res = await stub.fetch("https://order-session/refresh", { method: "POST", headers: { "x-order-id": orderId, "content-type": "application/json" }, body: JSON.stringify({ proofAdded: !!opts.proofAdded }) });
    await res.body?.cancel();
  } catch (e) { console.error("Order session push skipped", String(e).slice(0, 160)); }
}

/* ---------- the Durable Object ---------- */
interface Meta { orderId: string; createdAt: number; expiresAt: number }
interface ChatMsg { id: string; from: OrderRole; name: string; text: string; at: number }
interface Attachment { role: OrderRole; name: string; last: number }

export class OrderSession extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Keep-alive frames are answered without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url), orderId = request.headers.get("x-order-id") || "";
    if (url.pathname.startsWith("/support/")) return supportFetch(this.ctx, this.env, request);   // live support rooms: names "support:<id>" and "support:queue"
    if (!ORDER_ID_RE.test(orderId)) return new Response("Bad request", { status: 400 });
    const meta = await this.ctx.storage.get<Meta>("meta");
    if (meta && (meta.orderId !== orderId)) return new Response("Bad request", { status: 400 });
    if (meta && Date.now() >= meta.expiresAt) await this.expire();          // a late alarm never leaves an expired session serving
    if (url.pathname === "/connect") return this.connect(request, orderId);
    if (url.pathname === "/refresh" && request.method === "POST") return this.refresh(request, orderId);
    return new Response("Not found", { status: 404 });
  }

  private async ensureMeta(orderId: string, extendForProof = false): Promise<Meta> {
    const now = Date.now();
    let meta = await this.ctx.storage.get<Meta>("meta");
    if (!meta) meta = { orderId, createdAt: now, expiresAt: now + SESSION_TTL_MS };
    if (extendForProof) meta = { ...meta, expiresAt: Math.max(meta.expiresAt, now + SESSION_TTL_MS) };
    await this.ctx.storage.put("meta", meta);
    const alarm = await this.ctx.storage.getAlarm();
    if (alarm !== meta.expiresAt) await this.ctx.storage.setAlarm(meta.expiresAt);
    return meta;
  }

  private open(): WebSocket[] { return this.ctx.getWebSockets().filter(ws => ws.readyState === WebSocket.OPEN); }
  private send(ws: WebSocket, msg: unknown) { try { ws.send(JSON.stringify(msg)); } catch { /* socket already gone */ } }
  private broadcast(msg: unknown) { const s = JSON.stringify(msg); for (const ws of this.open()) { try { ws.send(s); } catch { /* gone */ } } }
  private closeAll(code: number, reason: string) { for (const ws of this.ctx.getWebSockets()) { try { ws.close(code, reason); } catch { /* gone */ } } }

  private async wipe() {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  private async connect(request: Request, orderId: string): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("Expected WebSocket", { status: 426 });
    const role = request.headers.get("x-role") === "shop" ? "shop" : request.headers.get("x-role") === "buyer" ? "buyer" : null;
    if (!role) return new Response("Forbidden", { status: 403 });
    const name = (request.headers.get("x-name") || "").slice(0, 40);
    const state = await readLiveState(this.env, orderId);                 // hydrate from D1 on open
    if (!state) return new Response("Not found", { status: 404 });
    const pair = new WebSocketPair(), client = pair[0], server = pair[1];
    this.ctx.acceptWebSocket(server, [role]);
    server.serializeAttachment({ role, name, last: 0 } satisfies Attachment);
    if (state.closed) {
      this.send(server, { t: "state", state, session: null });
      this.send(server, { t: "closed" });
      server.close(CLOSE_ORDER_CLOSED, "Order closed");
      if (await this.ctx.storage.get("meta")) await this.wipe();
      return new Response(null, { status: 101, webSocket: client });
    }
    const meta = await this.ensureMeta(orderId);
    await this.ctx.storage.put("snap", state);
    const chat = (await this.ctx.storage.get<ChatMsg[]>("chat")) || [];
    this.send(server, { t: "state", state, session: { createdAt: meta.createdAt, expiresAt: meta.expiresAt } });
    this.send(server, { t: "chat_history", list: chat });
    this.broadcast({ t: "presence", roles: this.presence() });
    return new Response(null, { status: 101, webSocket: client });
  }

  private presence() {
    const roles = { buyer: 0, shop: 0 };
    for (const ws of this.open()) { const a = ws.deserializeAttachment() as Attachment | null; if (a?.role) roles[a.role] += 1; }
    return roles;
  }

  private async refresh(request: Request, orderId: string): Promise<Response> {
    let proofAdded = false;
    try { proofAdded = !!(await request.json<any>())?.proofAdded; } catch { proofAdded = false; }
    const hasMeta = !!(await this.ctx.storage.get("meta"));
    // No session and no viewers: nothing to push, and no state is created (except to schedule a new proof's 1-hour deletion).
    if (!hasMeta && !proofAdded && !this.open().length) return new Response(null, { status: 204 });
    const state = await readLiveState(this.env, orderId);
    if (!state) { this.closeAll(CLOSE_ORDER_CLOSED, "Order not found"); await this.wipe(); return new Response(null, { status: 204 }); }
    if (state.closed) {
      this.broadcast({ t: "state", state, session: null });
      this.broadcast({ t: "closed" });
      this.closeAll(CLOSE_ORDER_CLOSED, "Order closed");
      await this.wipe();
      return new Response(null, { status: 204 });
    }
    const meta = await this.ensureMeta(orderId, proofAdded);
    await this.ctx.storage.put("snap", state);
    this.broadcast({ t: "state", state, session: { createdAt: meta.createdAt, expiresAt: meta.expiresAt } });
    return new Response(null, { status: 204 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (isSupportAttachment(ws.deserializeAttachment())) return supportMessage(this.ctx, this.env, ws, message);
    if (typeof message !== "string" || message.length > FRAME_MAX) return;
    let msg: any; try { msg = JSON.parse(message); } catch { return; }
    if (!msg || msg.t !== "chat") return;
    const a = ws.deserializeAttachment() as Attachment | null;
    if (!a?.role) { ws.close(1008, "Unauthorized"); return; }
    const text = typeof msg.text === "string" ? msg.text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, CHAT_MAX_CHARS) : "";
    if (!text) return;
    const now = Date.now();
    if (now - a.last < CHAT_MIN_GAP_MS) { this.send(ws, { t: "notice", text: "You are sending messages too quickly." }); return; }
    const meta = await this.ctx.storage.get<Meta>("meta"), snap = await this.ctx.storage.get<LiveState>("snap");
    if (!meta || now >= meta.expiresAt) { await this.expire(); return; }
    if (snap?.closed) { this.send(ws, { t: "notice", text: "This order is closed. Chat is off." }); return; }
    ws.serializeAttachment({ ...a, last: now } satisfies Attachment);
    const m: ChatMsg = { id: crypto.randomUUID().slice(0, 12), from: a.role, name: a.name, text, at: now };
    const chat = ((await this.ctx.storage.get<ChatMsg[]>("chat")) || []).concat(m).slice(-CHAT_CAP);
    await this.ctx.storage.put("chat", chat);
    this.broadcast({ t: "chat", m });
  }

  async webSocketClose(ws: WebSocket, code: number, _reason: string, _wasClean: boolean): Promise<void> {
    if (isSupportAttachment(ws.deserializeAttachment())) return supportClose(this.ctx, this.env, ws, code);
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code, "Bye"); } catch { /* already closed */ }
    await this.afterLeave(ws);
  }
  async webSocketError(ws: WebSocket): Promise<void> {
    if (isSupportAttachment(ws.deserializeAttachment())) return supportClose(this.ctx, this.env, ws, 1011);
    try { ws.close(1011, "Error"); } catch { /* already closed */ }
    await this.afterLeave(ws);
  }
  private async afterLeave(left: WebSocket) {
    const rest = this.open().filter(ws => ws !== left);
    if (!rest.length) { await this.ctx.storage.delete("chat"); return; }        // last viewer gone: the ephemeral chat goes with them
    const roles = { buyer: 0, shop: 0 };
    for (const ws of rest) { const a = ws.deserializeAttachment() as Attachment | null; if (a?.role) roles[a.role] += 1; }
    const s = JSON.stringify({ t: "presence", roles });
    for (const ws of rest) { try { ws.send(s); } catch { /* gone */ } }
  }

  async alarm(): Promise<void> { if (await isSupportRoom(this.ctx)) return supportAlarm(this.ctx, this.env); await this.expire(); }

  /** 1-hour end of a live session: delivery proofs leave R2 and D1, viewers are told and disconnected, and the object keeps nothing. */
  private async expire() {
    const meta = await this.ctx.storage.get<Meta>("meta");
    if (meta?.orderId) await deleteDeliveryProofs(this.env, meta.orderId, true);
    this.broadcast({ t: "expired" });
    this.closeAll(CLOSE_SESSION_EXPIRED, "Session expired");
    await this.wipe();
  }
}
