"use client";

import { Wallet } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  BaseError, ContractFunctionRevertedError, formatUnits, getAddress, isAddress, zeroAddress, type Hash,
} from "viem";
import { useConnection, useConnect, useConnectors, useDisconnect, usePublicClient, useSwitchChain } from "wagmi";
import { getWalletClient } from "wagmi/actions";
import { base } from "wagmi/chains";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { CopyHex } from "@/components/copy-hex";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@/components/ui/field";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  checkedSwapRequest, inputCurrency, maxMinOut, maxTakeBps, minimumDelivery, outputCurrency,
  parsePoolKey, parseTokenAmount, poolFields, swapApproval, type PoolFields,
} from "@/lib/checked-swap";
import { cn } from "@/lib/utils";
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

  const poolInvalid = Boolean(fields.currency0 && fields.currency1 && fields.fee && fields.tickSpacing && fields.hooks && !key);
  const amountInvalid = Boolean(preview && amount.trim() && (!amountIn || inputDecimals === null));
  const minimumInvalid = Boolean(preview && minOutRaw === null);
  const limitInvalid = limit === null;
  const disabled = Boolean(busy);

  return (
    <div className="mt-8 grid items-start gap-5 lg:grid-cols-[1.2fr_1fr]">
      <Card>
        <CardHeader>
          <CardTitle><h2>Swap settings</h2></CardTitle>
          <CardDescription>Enter the Uniswap v4 pool key and the amount you want to swap.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <FieldSet disabled={disabled} className="min-w-0">
            <FieldLegend>Pool key</FieldLegend>
            <FieldGroup className="grid grid-cols-2 gap-4">
              {poolFields.map((field) => {
                const numeric = field === "fee" || field === "tickSpacing";
                return (
                  <Field key={field} data-disabled={disabled} data-invalid={poolInvalid}
                    className={cn(!numeric && "col-span-2")}>
                    <FieldLabel htmlFor={field}>{poolLabels[field]}</FieldLabel>
                    <Input id={field} value={fields[field]}
                      placeholder={field === "fee" ? "500" : field === "tickSpacing" ? "10" : "0x…"}
                      inputMode={numeric ? "numeric" : "text"}
                      autoComplete="off" spellCheck={false}
                      disabled={disabled} aria-invalid={poolInvalid}
                      aria-describedby={poolInvalid ? "pool-error" : undefined}
                      onChange={(event) => setFields({ ...fields, [field]: event.target.value.trim() })} />
                  </Field>
                );
              })}
              {poolInvalid && <FieldError id="pool-error" className="col-span-2">Check the addresses, currency order, fee and tick spacing.</FieldError>}
            </FieldGroup>
          </FieldSet>
          <Separator />
          <FieldSet disabled={disabled} className="min-w-0">
            <FieldLegend>Trade parameters</FieldLegend>
            <FieldGroup className="grid grid-cols-2 gap-4">
              <Field data-disabled={disabled} className="min-w-0 col-span-2">
                <FieldTitle id="direction-label">Direction</FieldTitle>
                <ToggleGroup type="single" value={String(zeroForOne)} disabled={disabled}
                  aria-labelledby="direction-label" variant="outline"
                  className="flex-wrap"
                  onValueChange={(value) => { if (value) setZeroForOne(value === "true"); }}>
                  <ToggleGroupItem type="button" value="true">Currency 0 → 1</ToggleGroupItem>
                  <ToggleGroupItem type="button" value="false">Currency 1 → 0</ToggleGroupItem>
                </ToggleGroup>
                {key && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {inputSymbol ?? <CopyHex label="input token address" value={inputCurrency(key, zeroForOne)} />}
                    <span aria-hidden="true">→</span>
                    {outputSymbol ?? <CopyHex label="output token address" value={outputCurrency(key, zeroForOne)} />}
                  </div>
                )}
              </Field>
              <Field data-disabled={disabled} data-invalid={amountInvalid}>
                <FieldLabel htmlFor="amount-in">Amount in{inputSymbol ? ` (${inputSymbol})` : ""}</FieldLabel>
                <Input id="amount-in" value={amount} placeholder="0.0" inputMode="decimal" maxLength={300}
                  disabled={disabled} aria-invalid={amountInvalid}
                  aria-describedby={amountInvalid ? "amount-error" : undefined}
                  onChange={(event) => setAmount(event.target.value)} />
                {amountInvalid && <FieldError id="amount-error">
                  {inputDecimals === null ? "Token decimals are unavailable." : "Enter a positive amount in the token’s supported precision."}
                </FieldError>}
              </Field>
              <Field data-disabled={disabled} data-invalid={minimumInvalid}>
                <FieldLabel htmlFor="min-out">Minimum output{outputSymbol ? ` (${outputSymbol})` : ""}</FieldLabel>
                <Input id="min-out" value={minOut} placeholder="Optional" inputMode="decimal" maxLength={300}
                  disabled={disabled} aria-invalid={minimumInvalid}
                  aria-describedby={minimumInvalid ? "minimum-error" : undefined}
                  onChange={(event) => setMinOut(event.target.value)} />
                {minimumInvalid && <FieldError id="minimum-error">
                  {outputDecimals === null ? "Token decimals are unavailable." : "Enter a valid minimum in the token’s supported precision."}
                </FieldError>}
              </Field>
              <Field data-disabled={disabled} data-invalid={limitInvalid} className="col-span-2">
                <div className="flex items-center justify-between gap-3">
                  <FieldLabel htmlFor="take-bps">Max take (bps)</FieldLabel>
                  <Input id="take-bps" className="w-24" type="number" min={0} max={maxTakeBps} step={1}
                    value={limitText} disabled={disabled} aria-invalid={limitInvalid} aria-describedby="take-help"
                    onChange={(event) => setLimitText(event.target.value)} />
                </div>
                <Slider aria-label="Max take in basis points" aria-describedby="take-help" aria-invalid={limitInvalid}
                  min={0} max={maxTakeBps} step={1} value={[limit ?? 0]} disabled={disabled} className="py-2"
                  onValueChange={([value]) => setLimitText(String(value))} />
                {limitInvalid ? <FieldError id="take-help">Enter a whole number from 0 to 10,000 bps.</FieldError> : (
                  <FieldDescription id="take-help">{formatUnits(BigInt(limit), 2)}% below hookless output</FieldDescription>
                )}
              </Field>
            </FieldGroup>
          </FieldSet>
        </CardContent>
      </Card>

      <Card className="min-w-0">
        <CardHeader>
          <CardTitle><h2>Live preview</h2></CardTitle>
          <CardDescription>
            {preview ? `Base block ${BigInt(preview.blockNumber).toLocaleString("en-US")}` : "Enter a pool key and an amount to see the preview."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-3" aria-live="polite">
            <dl className="flex flex-col gap-3">
              <div>
                <dt className="text-muted-foreground">CoreSim hookless output</dt>
                <dd className="font-mono wrap-anywhere">{amountIn ? displayOutput(coreOut) : "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">V4Quoter quote</dt>
                <dd className="font-mono wrap-anywhere">{amountIn ? displayOutput(preview?.quotedOutput ?? null) : "—"}</dd>
              </div>
            </dl>
            <Separator />
            <dl>
              <dt className="font-medium">The swap reverts if you receive less than</dt>
              <dd className="mt-1 font-mono font-semibold wrap-anywhere">{required === null ? "—" : displayOutput(required)}</dd>
            </dl>
          </div>
          {required !== null && <p className="text-xs text-muted-foreground">
            This threshold uses the preview block. CheckedSwap recalculates it from pool state when your swap executes.
          </p>}
          {key && (query !== previewParams || isPending) && (
            <p role="status" className="flex items-center gap-2 text-muted-foreground"><Spinner aria-hidden="true" /> Loading Base preview…</p>
          )}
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
            <Alert><AlertTitle>The latest ProbeVerifier verdict is unavailable</AlertTitle></Alert>
          )}

        </CardContent>
        <CardFooter className="flex flex-col items-stretch gap-3">
          <div className="flex flex-col gap-3">
            {account.isConnected && (
              <div className="flex items-center justify-between gap-3">
                {account.address && <CopyHex label="wallet address" value={account.address} />}
                <Button variant="ghost" size="sm" disabled={Boolean(busy)} onClick={() => disconnect()}>Disconnect</Button>
              </div>
            )}
            {!account.isConnected && hasWallet === false && (
              <Alert>
                <Wallet aria-hidden="true" />
                <AlertTitle>No injected wallet detected.</AlertTitle>
                <AlertDescription>Open this page in a browser with an Ethereum wallet.</AlertDescription>
              </Alert>
            )}
            {!account.isConnected && hasWallet && (
              <Button variant="outline" className="w-full" disabled={connecting} onClick={() => connect({ connector: connectors[0] })}>
                {connecting && <Spinner data-icon="inline-start" aria-hidden="true" />}
                {connecting ? "Connecting…" : "Connect browser wallet"}
              </Button>
            )}
            {account.isConnected && !onBase && (
              <Button variant="outline" className="w-full" disabled={switching || Boolean(busy)} onClick={() => switchChain({ chainId: base.id })}>
                {switching && <Spinner data-icon="inline-start" aria-hidden="true" />}
                {switching ? "Switching…" : "Wrong network · Switch to Base"}
              </Button>
            )}
            <Button className="w-full" disabled={!canSwap} onClick={() => void submit()}>
              {busy && <Spinner data-icon="inline-start" aria-hidden="true" />}
              <span aria-live="polite">{busy ?? (!checkedSwap ? "CheckedSwap is not deployed yet" : "Review checked swap")}</span>
            </Button>
          </div>

          {transactions.length > 0 && (
            <ul className="flex flex-col gap-2" aria-live="polite">
              {transactions.map(({ step, hash, status }) => (
                <li key={step} className="flex items-center justify-between gap-3">
                  <span>{step} · {status}</span>
                  <CopyHex value={hash} label={`${step.toLowerCase()} transaction`} newTab href={`https://basescan.org/tx/${hash}`} />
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
        </CardFooter>
      </Card>
    </div>
  );
}
