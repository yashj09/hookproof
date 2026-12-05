"use server";

import { redirect } from "next/navigation";
import { getAddress, isAddress } from "viem";
import { normalize } from "viem/ens";
import { ethereumReader } from "@/lib/chain";

export async function lookupWallet(_state: string, data: FormData): Promise<string> {
  const input = data.get("wallet");
  const value = typeof input === "string" ? input.trim() : "";
  if (isAddress(value)) redirect(`/wallet/${getAddress(value)}`);

  if (!value.includes(".") || value.length > 255) {
    return "Enter a valid Base wallet address or ENS name.";
  }

  let name;
  try {
    name = normalize(value);
  } catch {
    return "Enter a valid ENS name.";
  }

  let address;
  try {
    address = await ethereumReader().getEnsAddress({ name });
  } catch {
    return "Ethereum name resolution is temporarily unavailable.";
  }

  if (!address) return "This ENS name has no Ethereum address record.";
  redirect(`/wallet/${address}`);
}
