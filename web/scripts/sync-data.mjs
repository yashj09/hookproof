// Copies the agent feed, the Base Sepolia deployment and the CoreSim runtime into web/data so the build is self-contained.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const web = new URL("../", import.meta.url);
const path = (relative) => fileURLToPath(new URL(relative, web));

for (const file of ["web-feed.json", "scan-summary.json"]) {
  copyFileSync(path(`../agent/data/${file}`), path(`data/${file}`));
}
copyFileSync(path("../contracts/deployments/base-sepolia.json"), path("data/base-sepolia.json"));

const artifact = path("../contracts/out/CoreSimLens.sol/CoreSimLens.json");
if (existsSync(artifact)) {
  const runtime = JSON.parse(readFileSync(artifact, "utf8")).deployedBytecode?.object;
  if (typeof runtime !== "string" || !/^0x(?:[a-f0-9]{2})+$/i.test(runtime)) {
    throw new Error("CoreSimLens artifact has no usable runtime bytecode");
  }
  writeFileSync(path("data/coresim-runtime.json"), JSON.stringify({ runtime }) + "\n");
}
console.log("synced web/data");
