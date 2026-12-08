// Minimal typing so the project compiles even if the package ships no types.
// argon2-wasm-edge is used ONLY to verify legacy Argon2id hashes during migration (loaded on demand in src/security.ts).
declare module "argon2-wasm-edge" {
  export function argon2Verify(options: { password: string | Uint8Array; hash: string }): Promise<boolean>;
}
