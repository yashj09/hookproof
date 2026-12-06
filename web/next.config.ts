import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

// Prefer the fresh Foundry artifact; fall back to the copy bundled by scripts/sync-data.mjs so a deploy needs no contracts build.
function readLensBytecode(): string {
  for (const [file, pick] of [
    [resolve("..", "contracts", "out", "CoreSimLens.sol", "CoreSimLens.json"), (json: any) => json.deployedBytecode?.object],
    [resolve("data", "coresim-runtime.json"), (json: any) => json.runtime],
  ] as const) {
    try {
      const bytecode = pick(JSON.parse(readFileSync(file, "utf8")));
      if (typeof bytecode !== "string" || !/^0x(?:[a-f0-9]{2})+$/i.test(bytecode)) {
        throw new Error(`${file} has no usable CoreSimLens runtime bytecode`);
      }
      return bytecode;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return "";
}

const config: NextConfig = {
  env: {
    CORESIM_RUNTIME: readLensBytecode(),
  },
  outputFileTracingRoot: resolve(".."),
  turbopack: { root: resolve("..") },
  poweredByHeader: false,
  serverExternalPackages: ["viem"],
};

export default config;
