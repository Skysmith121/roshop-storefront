// Minimal typing so the project compiles even if the package ships no types.
declare module "argon2-wasm-edge" {
  export function argon2id(options: {
    password: string | Uint8Array;
    salt: string | Uint8Array;
    parallelism: number;
    iterations: number;
    memorySize: number;
    hashLength: number;
    outputType?: "hex" | "binary" | "encoded";
  }): Promise<string>;
  export function argon2Verify(options: { password: string | Uint8Array; hash: string }): Promise<boolean>;
}
