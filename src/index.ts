import type { Env, AuthUser } from "./types";
import { json, error, requireUser, assertSameOrigin } from "./security";
import * as Auth from "./auth";
import * as Profiles from "./profiles";
import * as Market from "./marketplace";
import * as Shops from "./shops";
import * as Loyalty from "./loyalty";
import * as Orders from "./orders";
import * as Premium from "./premium";
import { setPartner } from "./partner/routes";
import { searchProfiles } from "./profile-search/search";
import * as Checkout from "./premiumCheckout";
import * as Notifications from "./notifications";
import * as Admin from "./admin";
import * as Support from "./support";
import * as Staff from "./staff";
import * as PlatformStaff from "./platform-staff";
import { handleSupportLiveRoute, publicStatus } from "./support-live";
import * as Promos from "./promos";
import * as Announcement from "./announcement";
import * as PaymentQr from "./paymentQr";
import { handleCustomerRobloxRoute } from "./roblox-gifting/customer-username-routes";
import { handleShopServicesPublicRoute, handleShopServicesOwnerRoute } from "./roblox-gifting/phase2-routes";
import { handleOrderServiceRoute } from "./roblox-gifting/order-service-routes";
import { sweepClosedOrderProofs } from "./roblox-gifting/order-proof-purge";
import { processProofDeletions, housekeeping, processObjectCleanup } from "./retention";
import { handleOrderSessionRoute, pushOrderSession } from "./order-session";

/* Per-order live session Durable Object (bound as ORDER_SESSION in wrangler.jsonc). */
export { OrderSession } from "./order-session";

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url), method = request.method;
  const seg = url.pathname.split("/").filter(Boolean);           // e.g. ["api","shops","shp_1","products"]
  const [root, a, b, c, d] = seg;

  // Anything that is not the API or media is a static page (SPA); the assets layer normally handles this first.
  if (root !== "api" && root !== "media") return env.ASSETS.fetch(request);

  if (root === "media") return method === "GET" && a === "shop" && seg.length === 4 ? Shops.serveMedia(env, b, c) : error("Not found.", 404);

  /* shop services (Robux via Plus, In-Game Gifting, experiences): public reads */
  { const r = await handleShopServicesPublicRoute(request, env, method, seg); if (r) return r; }

  /* ---- public ---- */
  if (method === "GET" && a === "profile-search") return searchProfiles(env, url);
  if (method === "GET" && a === "profiles") return Profiles.getProfile(env, seg.slice(2).join("/"));
  if (method === "GET" && a === "marketplace") {
    if (b === "shops" && seg.length === 3) return Market.listShops(env, url);
    if (b === "shops" && seg.length === 4) return Market.shopDetail(env, c, await requireUser(request, env));
    if (b === "stats") return Market.stats(env);
  }
  if (method === "GET" && a === "premium" && b === "info" && seg.length === 3) return Premium.premiumInfo(env);   // public Premium page: plans and prices only
  if (method === "POST" && a === "auth" && b === "register") return Auth.register(request, env);
  if (method === "POST" && a === "auth" && b === "login") return Auth.login(request, env);
  if (method === "POST" && a === "auth" && b === "logout") return Auth.logout(request, env);
  if (method === "POST" && a === "auth" && b === "recover") return Auth.recover(request, env);
  if (method === "POST" && a === "bootstrap" && b === "owner") return Admin.bootstrapOwner(request, env);
  if (method === "GET" && a === "announcement" && seg.length === 2) return Announcement.current(env);   // public banner; only a live announcement is ever returned
  if (method === "GET" && a === "setup" && b === "status") {
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM accounts WHERE role='platform_owner'").first<{ n: number }>();
    return json({ configured: !!env.BOOTSTRAP_SECRET, ownerExists: (n?.n ?? 0) > 0 });
  }

  if (method === "GET" && a === "support-live" && b === "status" && seg.length === 3) return publicStatus(env);   // public: only online / away text and whether requests are allowed

  /* ---- authenticated ---- */
  const user = await requireUser(request, env);
  if (method === "GET" && a === "auth" && b === "me") return user ? json({ user, staff: await Staff.counts(env, user), platformStaff: await PlatformStaff.publicAccess(env, user) }) : error("Authentication required.", 401);
  if (!user) return error("Authentication required.", 401);
  if (method !== "GET" && !assertSameOrigin(request)) return error("Invalid request origin.", 403);
  return authed(request, env, user, method, seg);
}

async function authed(request: Request, env: Env, user: AuthUser, method: string, seg: string[]): Promise<Response> {
  const [, a, b, c, d, e] = seg, n = seg.length;
  const is = (m: string, ...parts: (string | null)[]) => method === m && n === parts.length + 1 && parts.every((p, i) => p === null || seg[i + 1] === p);

  /* live human support: customers (own chat) and agents (Platform Owner or active Customer Support; checked inside) */
  { const r = await handleSupportLiveRoute(request, env, user, method, seg); if (r) return r; }

  /* private Roblox username (own account only) */
  { const r = await handleCustomerRobloxRoute(request, env, user, method, seg); if (r) return r; }

  /* shop services: owner management (Phase 2) */
  { const r = await handleShopServicesOwnerRoute(request, env, user, method, seg); if (r) return r; }

  /* dedicated order session: role-aware snapshot and the live WebSocket into the order's Durable Object */
  { const r = await handleOrderSessionRoute(request, env, user, method, seg); if (r) return r; }

  /* service orders, staff final price, delivery proof, order close with immediate proof purge (Phase 3); answers before the orders block below */
  {
    const r = await handleOrderServiceRoute(request, env, user, method, seg);
    if (r) {
      // A successful buyer / shop mutation on one order is pushed live to everyone viewing that order's session.
      if (method === "POST" && r.ok && a === "orders" && n === 4 && (c === "status" || c === "delivery-proof" || c === "final-price"))
        await pushOrderSession(env, b, { proofAdded: c === "delivery-proof" });
      return r;
    }
  }

  /* applications */
  if (is("GET", "applications", "mine")) return Shops.myApplications(env, user);
  if (is("POST", "applications")) return Shops.submitApplication(request, env, user);
  if (is("POST", "applications", null, "withdraw")) return Shops.withdrawApplication(env, user, b);
  if (is("POST", "applications", null, "resubmit")) return Shops.resubmitApplication(request, env, user, b);

  /* shop owner */
  if (is("GET", "shops", "mine")) return Shops.listMyShops(env, user);
  if (a === "shops" && b && b !== "mine") {
    if (is("GET", "shops", b, "overview")) return Shops.shopOverview(env, user, b);
    if (is("GET", "shops", b, "products")) return Shops.listProducts(env, user, b);
    if (is("POST", "shops", b, "products")) return Shops.createProduct(request, env, user, b);
    if (is("PATCH", "shops", b, "products", null)) return Shops.updateProduct(request, env, user, b, d);
    if (is("GET", "shops", b, "orders")) return Orders.shopOrders(env, user, b);
    if (is("GET", "shops", b, "customers")) return Shops.listCustomers(env, user, b);
    if (is("GET", "shops", b, "export")) return Orders.exportShopData(env, user, b, new URL(request.url));   // owner only; generated on demand, never stored
    /* staff management: the shop's owner only */
    if (is("GET", "shops", b, "staff")) return Staff.listStaff(env, user, b);
    if (is("POST", "shops", b, "staff")) return Staff.inviteStaff(request, env, user, b);
    if (is("PATCH", "shops", b, "staff", null)) return Staff.updateStaff(request, env, user, b, d);
    if (is("DELETE", "shops", b, "staff", null)) return Staff.removeStaff(env, user, b, d);
    if (is("GET", "shops", b, "staff-activity")) return Staff.staffActivity(env, user, b);
    /* shop promo codes: the owner, or staff holding promos_manage (checked inside) */
    if (is("GET", "shops", b, "promo-codes")) return Promos.listShopPromos(env, user, b);
    if (is("POST", "shops", b, "promo-codes")) return Promos.createShopPromo(request, env, user, b);
    if (is("PATCH", "shops", b, "promo-codes", null)) return Promos.updateShopPromo(request, env, user, b, d);
    if (is("GET", "shops", b, "discounts")) return Shops.listDiscounts(env, user, b);
    if (is("POST", "shops", b, "discounts")) return Shops.createDiscount(request, env, user, b);
    if (is("PATCH", "shops", b, "discounts", null)) return Shops.setDiscountActive(request, env, user, b, d);
    if (is("DELETE", "shops", b, "discounts", null)) return Shops.deleteDiscount(env, user, b, d);
    if (is("GET", "shops", b, "loyalty")) return Loyalty.getLoyalty(env, user, b);
    if (is("PUT", "shops", b, "loyalty")) return Loyalty.setLoyaltySettings(request, env, user, b);
    if (is("POST", "shops", b, "loyalty", "tiers")) return Loyalty.createTier(request, env, user, b);
    if (is("PATCH", "shops", b, "loyalty", "tiers", null)) return Loyalty.updateTier(request, env, user, b, e);
    if (is("DELETE", "shops", b, "loyalty", "tiers", null)) return Loyalty.deleteTier(env, user, b, e);
    if (is("PUT", "shops", b, "profile")) return Shops.updateProfile(request, env, user, b);
    if (is("PUT", "shops", b, "settings")) return Shops.updateSettings(request, env, user, b);
    if (is("PUT", "shops", b, "visibility")) return Shops.setVisibility(request, env, user, b);
    /* optional payment QR image (separate from settings so saving text instructions never writes to R2) */
    if (is("GET", "shops", b, "payment-qr", "info")) return PaymentQr.ownerInfo(env, user, b);
    if (is("GET", "shops", b, "payment-qr")) return PaymentQr.ownerImage(request, env, user, b);
    if (is("POST", "shops", b, "payment-qr")) return PaymentQr.uploadQr(request, env, user, b);
    if (is("DELETE", "shops", b, "payment-qr")) return PaymentQr.deleteQr(env, user, b);
    if (is("POST", "shops", b, "media", null)) return Shops.uploadMedia(request, env, user, b, d);
    if (is("DELETE", "shops", b, "media", null)) return Shops.deleteMedia(env, user, b, d);
  }

  /* staff: a person's own invitations and memberships */
  if (is("GET", "staff", "mine")) return Staff.myMemberships(env, user);
  if (is("POST", "staff", null, "respond")) return Staff.respondToInvite(request, env, user, b);
  if (is("POST", "staff", null, "leave")) return Staff.leaveShop(env, user, b);

  /* orders */
  if (is("GET", "orders", "mine")) return Orders.myOrders(env, user);
  if (is("POST", "orders", "preview")) return Orders.previewOrder(request, env, user);
  if (is("POST", "orders")) return Orders.createOrder(request, env, user);
  if (is("GET", "orders", null, "items")) return Orders.orderItems(env, user, b);
  if (is("GET", "orders", null, "payment-qr")) return PaymentQr.orderQr(request, env, user, b);
  if (is("POST", "orders", null, "status")) return Orders.updateOrderStatus(request, env, user, b);
  if (is("POST", "payment-proofs")) return Orders.uploadPaymentProof(request, env, user);
  if (is("GET", "payment-proofs", null)) return Orders.viewPaymentProof(env, user, b);
  if (is("GET", "orders", null, "proofs")) return Orders.listProofs(env, user, b);

  /* reports, support, tracking (each user only ever sees their own records) */
  if (is("POST", "reports")) return Support.submitReport(request, env, user);
  if (is("GET", "reports", "mine")) return Support.myReports(env, user);
  if (is("POST", "support")) return Support.submitSupport(request, env, user);
  if (is("GET", "support", "mine")) return Support.mySupport(env, user);
  if (is("GET", "track", null)) return Support.track(env, user, b);

  /* premium */
  if (is("GET", "premium", "requests")) return Premium.myPremiumRequests(env, user);
  if (is("POST", "premium", "requests")) return Premium.createPremiumRequest(request, env, user);
  if (is("POST", "premium", "redeem")) return Premium.redeemPremiumKey(request, env, user);
  /* premium secured checkout: a session belongs to ONE account (checked inside every handler), expires after 30 minutes and takes ONE proof submission */
  if (is("POST", "premium", "checkout-sessions")) return Checkout.createSession(request, env, user);
  if (is("GET", "premium", "checkout-sessions", null)) return Checkout.getSession(env, user, c);
  if (is("POST", "premium", "checkout-sessions", null, "submit")) return Checkout.submitProof(request, env, user, c);
  if (is("POST", "premium", "checkout-sessions", null, "cancel")) return Checkout.cancelSession(env, user, c);
  if (is("GET", "premium", "checkout-sessions", null, "methods", null, "qr")) return Checkout.sessionQr(request, env, user, c, e);
  if (is("GET", "premium", "tickets")) return Checkout.myTickets(env, user);
  if (is("GET", "premium", "tickets", "status")) return Checkout.ticketStatus(env, user, new URL(request.url));
  if (is("GET", "premium", "tickets", null, "proof")) return Checkout.ticketProof(env, user, c);   // the submitting customer or a Platform Owner only (checked inside)

  /* notifications inbox (own records only) */
  if (is("GET", "notifications")) return Notifications.listNotifications(env, user);
  if (is("GET", "notifications", "unread-count")) return Notifications.unreadCount(env, user);
  if (is("POST", "notifications", null, "read")) return Notifications.markRead(env, user, b);
  if (is("POST", "notifications", null, "activate")) return Notifications.activateFromNotification(env, user, b);

  if (is("POST", "partner", "shops", null)) return setPartner(request, env, user, c);

  /* platform owner only */
  if (a === "admin") {
    const url = new URL(request.url);
    if (user.role !== "platform_owner") {
      // Staff designations reach only their own endpoints; everything else (including staff management) stays Platform Owner only.
      const needs = PlatformStaff.adminNeeds(method, seg), pa = needs === "owner" ? null : await PlatformStaff.platformAccess(env, user);
      if (needs === "owner" || !pa || !needs.some(p => pa.perms.has(p))) return error("Not found.", 404);
      if (is("GET", "admin", "reports")) return Admin.listReports(env);
      if (is("POST", "admin", "reports", null, "review")) return Admin.reviewReport(request, env, user, c);
      if (is("GET", "admin", "shops", null, "products")) return Admin.shopProducts(env, c);
      if (is("POST", "admin", "products", null, "moderate")) return Admin.moderateProduct(request, env, user, c);
      if (is("GET", "admin", "support")) return Admin.listSupport(env, PlatformStaff.supportKindsFor(pa));
      if (is("POST", "admin", "support", null, "respond")) return Admin.respondSupport(request, env, user, c, PlatformStaff.supportKindsFor(pa));
      return error("Not found.", 404);
    }
    if (is("GET", "admin", "staff")) return PlatformStaff.listPlatformStaff(env);
    if (is("POST", "admin", "staff")) return PlatformStaff.addPlatformStaff(request, env, user);
    if (is("PATCH", "admin", "staff", null)) return PlatformStaff.updatePlatformStaff(request, env, user, c);
    if (is("DELETE", "admin", "staff", null)) return PlatformStaff.removePlatformStaff(env, user, c);
    if (is("GET", "admin", "overview")) return Admin.overview(env);
    if (is("GET", "admin", "users")) return Admin.listUsers(env, url);
    if (is("POST", "admin", "users", null, "status")) return Admin.setUserStatus(request, env, user, c);
    if (is("GET", "admin", "orders")) return Admin.listOrders(env, url);
    if (is("GET", "admin", "shops", null, "products")) return Admin.shopProducts(env, c);
    if (is("POST", "admin", "products", null, "moderate")) return Admin.moderateProduct(request, env, user, c);
    if (is("GET", "admin", "reports")) return Admin.listReports(env);
    if (is("POST", "admin", "reports", null, "review")) return Admin.reviewReport(request, env, user, c);
    if (is("GET", "admin", "support")) return Admin.listSupport(env);
    if (is("POST", "admin", "support", null, "respond")) return Admin.respondSupport(request, env, user, c);
    if (is("GET", "admin", "r2")) return Admin.r2Status(env);
    if (is("GET", "admin", "entitlements")) return Premium.listEntitlements(env);
    if (is("POST", "admin", "premium-requests", null, "reissue-key")) return Premium.reissueKey(env, user, c);
    if (is("GET", "admin", "applications")) return Shops.ownerApplications(env);
    if (is("POST", "admin", "applications", null, "review")) return Shops.reviewApplication(request, env, user, c);
    if (is("GET", "admin", "shops")) return Admin.listShops(env);
    if (is("POST", "admin", "shops", null, "verified")) return Admin.setVerified(request, env, user, c);
    if (is("POST", "admin", "shops", null, "premium-suspended")) return Admin.setPremiumSuspended(request, env, user, c);
    if (is("POST", "admin", "shops", null, "status")) return Admin.setShopStatus(request, env, user, c);
    if (is("GET", "admin", "premium-requests")) return Premium.listPremiumRequests(env);
    if (is("POST", "admin", "premium-requests", null, "review")) return Premium.reviewPremiumRequest(request, env, user, c);
    if (is("POST", "admin", "premium-requests", null, "revoke-key")) return Premium.revokeKeys(env, user, c);
        if (is("GET", "admin", "premium-payment-methods")) return Checkout.listMethods(env, user);
    if (is("POST", "admin", "premium-payment-methods")) return Checkout.createMethod(request, env, user);
    if (is("POST", "admin", "premium-payment-methods", "reorder")) return Checkout.reorderMethods(request, env, user);
    if (is("PATCH", "admin", "premium-payment-methods", null)) return Checkout.updateMethod(request, env, user, c);
    if (is("DELETE", "admin", "premium-payment-methods", null)) return Checkout.deleteMethod(env, user, c);
    if (is("GET", "admin", "premium-payment-methods", null, "qr")) return Checkout.methodQrImage(request, env, user, c);
    if (is("POST", "admin", "premium-payment-methods", null, "qr")) return Checkout.uploadMethodQr(request, env, user, c);
    if (is("DELETE", "admin", "premium-payment-methods", null, "qr")) return Checkout.deleteMethodQr(env, user, c);
    if (is("GET", "admin", "premium-activations")) return Checkout.adminList(env, user, new URL(request.url));
    if (is("GET", "admin", "premium-activations", null)) return Checkout.adminDetail(env, user, c);
    if (is("POST", "admin", "premium-activations", null, "review")) return Checkout.adminReview(request, env, user, c);
  if (is("GET", "admin", "premium-keys")) return Premium.listKeys(env);
    if (is("POST", "admin", "premium-keys")) return Premium.generateKeys(request, env, user);
    if (is("POST", "admin", "premium-keys", null, "revoke")) return Premium.revokeKey(env, user, c);
    if (is("GET", "admin", "settings")) return Admin.getSettings(env);
    if (is("POST", "admin", "settings")) return Admin.setSetting(request, env, user);
    if (is("GET", "admin", "audit")) return Admin.auditList(env);
    if (is("GET", "admin", "promo-codes")) return Promos.listPlatformPromos(env);
    if (is("POST", "admin", "promo-codes")) return Promos.createPlatformPromo(request, env, user);
    if (is("PATCH", "admin", "promo-codes", null)) return Promos.updatePlatformPromo(request, env, user, c);
    if (is("GET", "admin", "announcement")) return Announcement.adminView(env);
    if (is("POST", "admin", "announcement")) return Announcement.publish(request, env, user);
    if (is("POST", "admin", "announcement", "deactivate")) return Announcement.deactivate(env, user);
    if (is("DELETE", "admin", "announcement")) return Announcement.clear(env, user);
  }
  return error("Not found.", 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const response = await route(request, env);
      if (response.status === 101 || response.webSocket) return response;   // live order session: the WebSocket handshake passes through untouched
      const headers = new Headers(response.headers);
      headers.set("x-content-type-options", "nosniff");
      headers.set("referrer-policy", "strict-origin-when-cross-origin");
      if (!headers.has("content-security-policy")) headers.set("content-security-policy", "default-src 'none'; frame-ancestors 'none'");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    } catch (e) {
      console.error("Request failed", String(e));
      return error("An unexpected error occurred.", 500);
    }
  },
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(Promise.all([processProofDeletions(env), processObjectCleanup(env), housekeeping(env), sweepClosedOrderProofs(env)]));
  }
};
