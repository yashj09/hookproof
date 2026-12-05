"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  BaseError, ContractFunctionRevertedError, formatUnits, getAddress, isAddress, zeroAddress, type Hash,
} from "viem";
import { useConnection, useConnect, useConnectors, useDisconnect, usePublicClient, useSwitchChain } from "wagmi";
import { getWalletClient } from "wagmi/actions";
import { base } from "wagmi/chains";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  checkedSwapRequest, inputCurrency, maxMinOut, maxTakeBps, minimumDelivery, outputCurrency,
  parsePoolKey, parseTokenAmount, poolFields, swapApproval, type PoolFields,
} from "@/lib/checked-swap";
import { shortAddress } from "@/lib/format";
import type { SwapPreview } from "@/app/api/swap-preview/route";
import { config } from "./wagmi";

const configured = process.env.NEXT_PUBLIC_CHECKED_SWAP_ADDRESS;
const checkedSwap = configured && isAddress(configured, { strict: false }) && configured.toLowerCase() !== zeroAddress
  ? getAddress(configured) : null;

const poolLabels = {
  currency0: "Currency 0", currency1: "Currency 1", fee: "LP fee", tickSpacing: "Tick spacing", hooks: "Hook address",
};

type Step = "Approval" | "Swap";
type Tx = { step: Step; hash: Hash; status: "Pending" | "Confirmed" | "Failed" };

function swapError(error: unknown) {
  if (error instanceof BaseError) {
    const revert = error.walk((cause) => cause instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      if (revert.data?.errorName === "InsufficientOutput") {
        return "The simulated delivery was below your required output. Review the latest preview.";
      }
      if (revert.data?.errorName === "SenderDiscrimination") {
        return "CheckedSwap refuses this swap because the latest verdict flagged different behavior across sender paths.";
      }
    }
    return error.shortMessage;
  }
  return error instanceof Error ? error.message : "The transaction failed.";
}

export function SwapForm({ initialPool }: { initialPool: PoolFields }) {
  const [fields, setFields] = useState(initialPool);
  const [zeroForOne, setZeroForOne] = useState(true);
  const [amount, setAmount] = useState("");
  const [minOut, setMinOut] = useState("");
  const [limitText, setLimitText] = useState("50");
  const [hasWallet, setHasWallet] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const inFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [transactions, setTransactions] = useState<Tx[]>([]);

  const account = useConnection();
  const connectors = useConnectors();
  const { mutate: connect, error: connectError, isPending: connecting } = useConnect();
  const { mutate: disconnect } = useDisconnect();
  const { mutate: switchChain, error: switchError, isPending: switching } = useSwitchChain();
  const publicClient = usePublicClient({ chainId: base.id });

  useEffect(() => {
    const check = () => {
      void connectors[0]?.getProvider().then((provider) => setHasWallet(Boolean(provider)), () => setHasWallet(false));
    };
    check();
    window.addEventListener("ethereum#initialized", check);
    return () => window.removeEventListener("ethereum#initialized", check);
  }, [connectors]);

  const key = parsePoolKey(fields);
  const previewParams = key ? new URLSearchParams({
    currency0: key.currency0, currency1: key.currency1, fee: String(key.fee),
    tickSpacing: String(key.tickSpacing), hooks: key.hooks, zeroForOne: String(zeroForOne),
    amount,
  }).toString() : "";
  const [query, setQuery] = useState(previewParams);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(previewParams), 300);
    return () => clearTimeout(timer);
  }, [previewParams]);

  const { data, isError, isPending, refetch } = useQuery({
    queryKey: ["swap-preview", query],
    enabled: Boolean(query),
    refetchInterval: 5_000,
    retry: false,
    queryFn: async ({ signal }): Promise<SwapPreview> => {
      const response = await fetch(`/api/swap-preview?${query}`, { signal, cache: "no-store" });
      if (!response.ok) throw new Error("Couldn’t refresh the Base preview.");
      return response.json();
    },
  });

  const preview = query === previewParams && !isError ? data : undefined;
  const limit = /^\d+$/.test(limitText) && Number(limitText) <= maxTakeBps ? Number(limitText) : null;
  const inputDecimals = preview?.input.decimals ?? null;
  const outputDecimals = preview?.output.decimals ?? null;
  const minOutRaw = !minOut.trim() ? 0n : outputDecimals === null ? null : parseTokenAmount(minOut, outputDecimals, maxMinOut);
  const amountIn = preview?.amountIn ? BigInt(preview.amountIn) : null;
  const coreOut = preview?.coreOutput == null ? null : BigInt(preview.coreOutput);
  const required = coreOut === null || limit === null || minOutRaw === null ? null : minimumDelivery(coreOut, limit, minOutRaw);
  const inputSymbol = preview?.input.symbol;
  const outputSymbol = preview?.output.symbol;
  const onBase = account.isConnected && account.chainId === base.id;
  const canSwap = checkedSwap && onBase && key && amountIn && required !== null && (preview?.verdict === "clear" || preview?.verdict === "router-only") && !busy;

  function displayOutput(value: bigint | string | null) {
    if (value === null) return "Unavailable";
    const formatted = outputDecimals === null ? String(value) : formatUnits(BigInt(value), outputDecimals);
    return `${formatted} ${outputDecimals === null ? "raw units" : outputSymbol ?? "tokens"}`;
  }

  async function submit() {
    if (!canSwap || !key || !amountIn || limit === null || minOutRaw === null || !account.address ||
      !checkedSwap || !publicClient || inFlight.current) return;
    const address = account.address;
    const swap = { key, zeroForOne, amountIn, limit, minOut: minOutRaw };
    inFlight.current = true;
    setError(null);
    setTransactions([]);
    setBusy("Checking allowance…");

    const wallet = () => getWalletClient(config, { account: address, chainId: base.id });
    const confirm = async (step: Step, hash: Hash) => {
      setBusy(`Waiting for ${step.toLowerCase()}…`);
      setTransactions((list) => [...list, { step, hash, status: "Pending" }]);
      let cancelled = false;
      const receipt = await publicClient.waitForTransactionReceipt({
        hash,
        onReplaced: ({ reason, transaction }) => {
          cancelled = reason === "cancelled" || reason === "replaced";
          if (!cancelled) {
            setTransactions((list) => list.map((tx) => tx.step === step ? { ...tx, hash: transaction.hash } : tx));
          }
        },
      });
      const ok = receipt.status === "success" && !cancelled;
      setTransactions((list) => list.map((tx) => tx.step === step ? {
        ...tx, status: ok ? "Confirmed" : "Failed",
      } : tx));
      if (!ok) throw new Error(cancelled ? `${step} was replaced in the wallet.` : `${step} reverted on Base.`);
    };

    try {
      const approval = swapApproval(swap, checkedSwap, address);
      if (approval && await publicClient.readContract(approval.allowance) < amountIn) {
        setBusy("Approve in your wallet…");
        const hash = await (await wallet()).writeContract(approval.approve);
        await confirm("Approval", hash);
      }
      setBusy("Simulating checked swap…");
      const { request } = await publicClient.simulateContract({ ...checkedSwapRequest(checkedSwap, swap), account: address });
      setBusy("Confirm swap in your wallet…");
      await confirm("Swap", await (await wallet()).writeContract(request));
      void refetch();
    } catch (err) {
      setError(swapError(err));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  return (
    <div className="mt-8 grid items-start gap-6 lg:grid-cols-[1.2fr_1fr]">
      <Card>
        <CardHeader>
          <CardTitle><h2>Swap settings</h2></CardTitle>
          <CardDescription>Enter the Uniswap v4 pool key and the amount you want to swap.</CardDescription>
        </CardHeader>
        <CardContent>
          <fieldset disabled={Boolean(busy)} className="grid gap-4 sm:grid-cols-2">
            {poolFields.map((field) => (
              <div key={field} className={field === "fee" || field === "tickSpacing" ? "space-y-2" : "space-y-2 sm:col-span-2"}>
                <Label htmlFor={field}>{poolLabels[field]}</Label>
                <Input id={field} className="font-mono" value={fields[field]}
                  placeholder={field === "fee" ? "500" : field === "tickSpacing" ? "10" : "0x…"}
                  inputMode={field === "fee" || field === "tickSpacing" ? "numeric" : "text"}
                  autoComplete="off" spellCheck={false}
                  onChange={(event) => setFields({ ...fields, [field]: event.target.value.trim() })} />
              </div>
            ))}
            {fields.currency0 && fields.currency1 && fields.fee && fields.tickSpacing && fields.hooks && !key && (
              <p className="text-sm text-destructive sm:col-span-2">Check the addresses, currency order, fee and tick spacing.</p>
            )}
            <div className="space-y-2 border-t pt-4 sm:col-span-2">
              <Label htmlFor="direction">Direction</Label>
              <select id="direction" value={String(zeroForOne)} onChange={(event) => setZeroForOne(event.target.value === "true")}
                className="h-9 w-full rounded-lg border bg-background px-2.5 text-sm outline-ring focus-visible:outline-2 disabled:opacity-50">
                <option value="true">Currency 0 → Currency 1</option>
                <option value="false">Currency 1 → Currency 0</option>
              </select>
              {key && <p className="font-mono text-xs text-muted-foreground">
                {inputSymbol ?? shortAddress(inputCurrency(key, zeroForOne))} → {outputSymbol ?? shortAddress(outputCurrency(key, zeroForOne))}
              </p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="amount-in">Amount in{inputSymbol ? ` (${inputSymbol})` : ""}</Label>
              <Input id="amount-in" value={amount} placeholder="0.0" inputMode="decimal" maxLength={300}
                onChange={(event) => setAmount(event.target.value)} />
              {preview && amount.trim() && (!amountIn || inputDecimals === null) && (
                <p className="text-xs text-destructive">{inputDecimals === null ? "Token decimals are unavailable." : "Enter a positive amount in the token’s supported precision."}</p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="min-out">Minimum output{outputSymbol ? ` (${outputSymbol})` : ""}</Label>
              <Input id="min-out" value={minOut} placeholder="Optional" inputMode="decimal" maxLength={300}
                onChange={(event) => setMinOut(event.target.value)} />
              {preview && minOutRaw === null && <p className="text-xs text-destructive">
                {outputDecimals === null ? "Token decimals are unavailable." : "Enter a valid minimum in the token’s supported precision."}
              </p>}
            </div>
            <div className="space-y-2 sm:col-span-2">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="take-bps">Max take (bps)</Label>
                <Input id="take-bps" className="w-24 text-right tabular-nums" type="number" min={0} max={maxTakeBps} step={1}
                  value={limitText} onChange={(event) => setLimitText(event.target.value)} />
              </div>
              <input aria-label="Max take in basis points" type="range" min={0} max={maxTakeBps} step={1} value={limit ?? 0}
                onChange={(event) => setLimitText(event.target.value)} className="w-full accent-primary disabled:opacity-50" />
              <p className={limit === null ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                {limit === null ? "Enter a whole number from 0 to 10,000 bps." : `${formatUnits(BigInt(limit), 2)}% below hookless output`}
              </p>
            </div>
          </fieldset>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle><h2>Live preview</h2></CardTitle>
          <CardDescription>
            {preview ? `Base block ${BigInt(preview.blockNumber).toLocaleString("en-US")}` : "Enter a pool key and an amount to see the preview."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid gap-3 rounded-lg border bg-muted/35 p-4 text-sm" aria-live="polite">
            <div>
              <dt className="text-muted-foreground">CoreSim hookless output</dt>
              <dd className="font-mono break-all">{amountIn ? displayOutput(coreOut) : "—"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">V4Quoter quote</dt>
              <dd className="font-mono break-all">{amountIn ? displayOutput(preview?.quotedOutput ?? null) : "—"}</dd>
            </div>
            <div className="border-t pt-3">
              <dt className="font-medium">The swap reverts if you receive less than</dt>
              <dd className="mt-1 font-mono font-semibold break-all">{required === null ? "—" : displayOutput(required)}</dd>
            </div>
          </dl>
          {required !== null && <p className="text-xs text-muted-foreground">
            This threshold uses the preview block. CheckedSwap recalculates it from pool state when your swap executes.
          </p>}
          {key && (query !== previewParams || isPending) && <p role="status" className="text-sm text-muted-foreground">Loading Base preview…</p>}
          {key && isError && <Alert variant="destructive"><AlertTitle>Couldn’t refresh the Base preview</AlertTitle></Alert>}
          {preview?.verdict === "flagged" && (
            <Alert variant="destructive">
              <AlertTitle>Sender discrimination flagged</AlertTitle>
              <AlertDescription>The latest probe measured different behavior across sender paths. CheckedSwap can refuse flagged swaps, and signing is disabled here.</AlertDescription>
            </Alert>
          )}
          {preview?.verdict === "router-only" && (
            <Alert>
              <AlertTitle>This hook only accepts UniversalRouter</AlertTitle>
              <AlertDescription>The latest probe on this pool was refused from a fresh address and completed through UniversalRouter. CheckedSwap routes your swap the same way and still enforces your take limit.</AlertDescription>
            </Alert>
          )}
          {preview?.verdict === "unavailable" && (
            <p className="text-sm text-muted-foreground">The latest ProbeVerifier verdict is unavailable.</p>
          )}

          <div className="space-y-3 border-t pt-4">
            {account.isConnected && (
              <div className="flex items-center justify-between gap-3">
                <Badge variant="outline" className="font-mono" title={account.address}>{account.address && shortAddress(account.address)}</Badge>
                <Button variant="ghost" size="sm" disabled={Boolean(busy)} onClick={() => disconnect()}>Disconnect</Button>
              </div>
            )}
            {!account.isConnected && hasWallet === false && <p className="text-sm text-muted-foreground">No injected wallet detected. Open this page in a browser with an Ethereum wallet.</p>}
            {!account.isConnected && hasWallet && (
              <Button variant="outline" className="w-full" disabled={connecting} onClick={() => connect({ connector: connectors[0] })}>
                {connecting ? "Connecting…" : "Connect browser wallet"}
              </Button>
            )}
            {account.isConnected && !onBase && (
              <Button variant="outline" className="w-full" disabled={switching || Boolean(busy)} onClick={() => switchChain({ chainId: base.id })}>
                {switching ? "Switching…" : "Wrong network · Switch to Base"}
              </Button>
            )}
            <Button className="w-full" disabled={!canSwap} onClick={() => void submit()}>
              {busy ?? (!checkedSwap ? "CheckedSwap is not deployed yet" : "Review checked swap")}
            </Button>
          </div>

          {transactions.length > 0 && (
            <ul className="space-y-2 text-sm" aria-live="polite">
              {transactions.map(({ step, hash, status }) => (
                <li key={step} className="flex items-center justify-between gap-3">
                  <span>{step} · {status}</span>
                  <a className="text-primary hover:underline" href={`https://basescan.org/tx/${hash}`} target="_blank" rel="noreferrer">View on Basescan</a>
                </li>
              ))}
            </ul>
          )}
          {(error || connectError || switchError) && (
            <Alert variant="destructive">
              <AlertTitle>Wallet action failed</AlertTitle>
              <AlertDescription>{error ?? swapError(connectError ?? switchError)}</AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
