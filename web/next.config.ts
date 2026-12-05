import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

function readLensBytecode() {
  try {
    const artifact = JSON.parse(readFileSync(
      resolve("..", "contracts", "out", "CoreSimLens.sol", "CoreSimLens.json"), "utf8",
    ));
    const bytecode = artifact.deployedBytecode?.object;
    if (typeof bytecode !== "string" || !/^0x(?:[a-f0-9]{2})+$/i.test(bytecode)) {
      throw new Error("CoreSimLens artifact has no usable runtime bytecode");
    }
    return bytecode;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

const config: NextConfig = {
  env: { CORESIM_RUNTIME: readLensBytecode() },
  poweredByHeader: false,
  serverExternalPackages: ["viem"],
};

export default config;
