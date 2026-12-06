import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { rpcUrl } from "./config";
import { createHookproofServer, type Signer } from "./core";

function signer(): Signer | undefined {
  const key = process.env.HOOKPROOF_PRIVATE_KEY;
  if (!key) return undefined;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("Invalid HOOKPROOF_PRIVATE_KEY.");
  const account = privateKeyToAccount(key as Hex);
  const priority = process.env.HOOKPROOF_MAX_PRIORITY_FEE_WEI;
  if (priority && !/^\d{1,20}$/.test(priority)) throw new Error("Invalid HOOKPROOF_MAX_PRIORITY_FEE_WEI.");
  const maxPriorityFeePerGas = priority ? BigInt(priority) : undefined;
  const wallet = createWalletClient({ chain: baseSepolia, account, transport: http(rpcUrl(), { retryCount: 0 }) });
  return {
    address: account.address,
    send: ({ to, data, value, gas }) => wallet.sendTransaction({ to, data, value, gas, maxPriorityFeePerGas }),
  };
}

try {
  await createHookproofServer(signer()).connect(new StdioServerTransport());
} catch {
  console.error("Unable to start Hookproof MCP. Check the local configuration.");
  process.exitCode = 1;
}
