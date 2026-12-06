import { formatUnits } from "viem";

export function shortAddress(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export const numberFormat = new Intl.NumberFormat("en-US");

// Hook cost is always shown in percent. Basis points stay in tooltips.
export function costPercent(bps: number) {
  return `${(bps / 100).toFixed(2)}%`;
}

// A token amount for reading: grouped thousands and about six significant digits, truncated and never rounded up.
export function humanAmount(raw: bigint, decimals: number, significant = 6) {
  const negative = raw < 0n;
  const [whole, fraction = ""] = formatUnits(negative ? -raw : raw, decimals).split(".");
  const keep = whole === "0"
    ? (fraction.match(/^0*/)?.[0].length ?? 0) + significant
    : Math.max(2, significant - whole.length);
  const digits = fraction.slice(0, keep).replace(/0+$/, "");
  return `${negative ? "−" : ""}${numberFormat.format(BigInt(whole))}${digits ? `.${digits}` : ""}`;
}
