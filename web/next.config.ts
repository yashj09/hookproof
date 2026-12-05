import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";
import type { Abi } from "viem";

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

function readVerifierAbi() {
  try {
    const { abi } = JSON.parse(readFileSync(
      resolve("..", "contracts", "out", "ProbeVerifier.sol", "ProbeVerifier.json"), "utf8",
    )) as { abi: Abi };
    const views = new Set(["verdictCount", "verdicts", "pathFailures", "deliveredOut"]);
    return abi.filter((entry) => entry.type === "function" && views.has(entry.name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

const config: NextConfig = {
  env: {
    CORESIM_RUNTIME: readLensBytecode(),
    PROBE_VERIFIER_ABI: JSON.stringify(readVerifierAbi()),
  },
  outputFileTracingRoot: resolve(".."),
  turbopack: { root: resolve("..") },
  poweredByHeader: false,
  serverExternalPackages: ["viem"],
};

export default config;
