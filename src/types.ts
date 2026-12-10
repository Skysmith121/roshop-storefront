export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  PAYMENT_PROOFS?: R2Bucket;   // private payment proofs (optional binding; inactive until Platform Owner enables R2)
  MEDIA_BUCKET?: R2Bucket;     // public shop images (optional binding; inactive until Platform Owner enables R2)
  ORDER_SESSION?: DurableObjectNamespace;   // per-order live session (buyer + shop), one object per order via idFromName(orderId)
  BOOTSTRAP_SECRET?: string;
  APP_NAME?: string;
  ENABLE_PAYMENT_PROOF_UPLOADS?: string;
  ENABLE_R2_UPLOADS?: string;
}

export interface AuthUser {
  id: string;
  uid: string;
  username: string;
  role: "customer" | "shop_owner" | "platform_owner";
  status: string;
}
