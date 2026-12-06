"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { BaseError, ContractFunctionRevertedError, erc20Abi, parseUnits, type Hash } from "viem";
import { useConnection, useConnect, useConnectors, useDisconnect, usePublicClient, useSwitchChain } from "wagmi";
import { getWalletClient } from "wagmi/actions";
import { ArrowRight } from "lucide-react";
import { GlowingEffect } from "@/components/fx/glowing-effect";
import { Amount, Cost, ReceiptRow } from "@/components/receipt";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  checkedSwapRequest, inputCurrency, maxMinOut, minimumDelivery, parseTokenAmount, swapApproval,
} from "@/lib/checked-swap";
import { numberFormat, shortAddress } from "@/lib/format";
import { demoPool, demoPools, demoTokenAbi, testnet, tokenSymbol, type DemoPoolId } from "@/lib/testnet";
import type { SwapPreview } from "@/app/api/swap-preview/route";
import { config } from "./wagmi";

const chainId = testnet.chain.id;
const mintUnits = "1000";
const sliderMaxBps = 1_000;

type Step = "Mint" | "Approval" | "Swap";
type Tx = { step: Step; hash: Hash; status: "Pending" | "Confirmed" | "Failed" };

function swapError(error: unknown) {
  if (error instanceof BaseError) {
    const revert = error.walk((cause) => cause instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      if (revert.data?.errorName === "InsufficientOutput") {
        return "The swap would deliver less than your limit allows, so CheckedSwap reverted it. Nothing was spent.";
      }
      if (revert.data?.errorName === "SenderDiscrimination") {
        return "CheckedSwap refused this pool: the hook’s latest verdict shows it treats senders differently.";
      }
    }
    return error.shortMessage;
  }
  return error instanceof Error ? error.message : "The transaction failed.";
}

// A limit typed in percent, held as basis points for the contract.
function limitBps(text: string) {
  if (!/^\d{1,3}(?:\.\d{0,2})?$/.test(text.trim())) return null;
  const bps = Math.round(Number(text) * 100);
  return bps <= 10_000 ? bps : null;
}

export function SwapForm({ initialPool }: { initialPool: DemoPoolId }) {
  const [poolId, setPoolId] = useState<string>(initialPool);
  const [zeroForOne, setZeroForOne] = useState(true);
  const [amount, setAmount] = useState("10");
  const [minOut, setMinOut] = useState("");
  const [limitText, setLimitText] = useState("1");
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
  const publicClient = usePublicClient({ chainId });

  useEffect(() => {
    const check = () => {
      void connectors[0]?.getProvider().then((provider) => setHasWallet(Boolean(provider)), () => setHasWallet(false));
    };
    check();
    window.addEventListener("ethereum#initialized", check);
    return () => window.removeEventListener("ethereum#initialized", check);
  }, [connectors]);

  const pool = demoPool(poolId) ?? demoPools[0];
  const key = pool.key;
  const inputToken = inputCurrency(key, zeroForOne);
  const symbols = [tokenSymbol(key.currency0) ?? "token 0", tokenSymbol(key.currency1) ?? "token 1"];
  const previewParams = new URLSearchParams({ pool: pool.id, zeroForOne: String(zeroForOne), amount }).toString();
  const [query, setQuery] = useState(previewParams);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(previewParams), 300);
    return () => clearTimeout(timer);
  }, [previewParams]);

  const { data, isError, isPending, refetch } = useQuery({
    queryKey: ["swap-preview", query],
    refetchInterval: 8_000,
    retry: false,
    queryFn: async ({ signal }): Promise<SwapPreview> => {
      const response = await fetch(`/api/swap-preview?${query}`, { signal, cache: "no-store" });
      if (!response.ok) throw new Error("Couldn’t refresh the preview.");
      return response.json();
    },
  });

  const onChain = account.isConnected && account.chainId === chainId;
  const { data: balance, refetch: refetchBalance } = useQuery({
    queryKey: ["balance", inputToken, account.address],
    enabled: Boolean(publicClient && account.address),
    refetchInterval: 12_000,
    queryFn: () => publicClient!.readContract({
      address: inputToken, abi: erc20Abi, functionName: "balanceOf", args: [account.address!],
    }),
  });

  const preview = query === previewParams && !isError ? data : undefined;
  const limit = limitBps(limitText);
  const input = preview?.input ?? { decimals: null, symbol: symbols[zeroForOne ? 0 : 1] };
  const output = preview?.output ?? { decimals: null, symbol: symbols[zeroForOne ? 1 : 0] };
  const minOutRaw = !minOut.trim() ? 0n : output.decimals === null ? null : parseTokenAmount(minOut, output.decimals, maxMinOut);
  const amountIn = preview?.amountIn ? BigInt(preview.amountIn) : null;
  const coreOut = preview?.coreOutput == null ? null : BigInt(preview.coreOutput);
  const quoted = preview?.quotedOutput == null ? null : BigInt(preview.quotedOutput);
  const quotedCostBps = coreOut && quoted !== null && coreOut > 0n ? Number((coreOut - quoted) * 1_000_000n / coreOut) / 100 : null;
  const required = coreOut === null || limit === null || minOutRaw === null ? null : minimumDelivery(coreOut, limit, minOutRaw);
  const gateOpen = preview?.verdict === "clear" || preview?.verdict === "router-only";
  const short = amountIn !== null && balance !== undefined && balance < amountIn;
  const canSwap = onChain && amountIn && required !== null && gateOpen && !short && !busy;

  async function run(action: (address: `0x${string}`, confirm: (step: Step, hash: Hash) => Promise<void>) => Promise<void>) {
    if (!account.address || !publicClient || inFlight.current) return;
    inFlight.current = true;
    setError(null);
    setTransactions([]);
    const confirm = async (step: Step, hash: Hash) => {
      setBusy(`Waiting for ${step.toLowerCase()} to confirm`);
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
      setTransactions((list) => list.map((tx) => tx.step === step ? { ...tx, status: ok ? "Confirmed" : "Failed" } : tx));
      if (!ok) throw new Error(cancelled ? `${step} was replaced in the wallet.` : `${step} reverted on ${testnet.name}.`);
    };
    try {
      await action(account.address, confirm);
    } catch (err) {
      setError(swapError(err));
    } finally {
      inFlight.current = false;
      setBusy(null);
      void refetchBalance();
    }
  }

  const wallet = (address: `0x${string}`) => getWalletClient(config, { account: address, chainId });

  function mint() {
    if (input.decimals === null) return;
    const units = parseUnits(mintUnits, input.decimals);
    void run(async (address, confirm) => {
      setBusy("Confirm the mint in your wallet");
      const hash = await (await wallet(address)).writeContract({
        address: inputToken, abi: demoTokenAbi, functionName: "mint", args: [address, units],
      });
      await confirm("Mint", hash);
    });
  }

  function submit() {
    if (!canSwap || !amountIn || limit === null || minOutRaw === null || !publicClient) return;
    const swap = { key, zeroForOne, amountIn, limit, minOut: minOutRaw };
    void run(async (address, confirm) => {
      setBusy("Checking allowance");
      const approval = swapApproval(swap, testnet.checkedSwap, address);
      if (approval && await publicClient.readContract(approval.allowance) < amountIn) {
        setBusy("Approve in your wallet");
        await confirm("Approval", await (await wallet(address)).writeContract(approval.approve));
      }
      setBusy("Simulating the swap");
      const { request } = await publicClient.simulateContract({ ...checkedSwapRequest(testnet.checkedSwap, swap), account: address });
      setBusy("Confirm the swap in your wallet");
      await confirm("Swap", await (await wallet(address)).writeContract(request));
      void refetch();
    });
  }

  const amountInvalid = Boolean(preview && amount.trim() && !amountIn);
  const minimumInvalid = Boolean(preview && minOutRaw === null);
  const limitInvalid = limit === null;
  const disabled = Boolean(busy);
  const loading = query !== previewParams || isPending;

  return (
    <div data-reveal="" className="tile beam mx-auto w-full max-w-xl shadow-2xl shadow-black/10">
      <GlowingEffect proximity={160} />
      <FieldGroup className="gap-6 p-4 sm:p-6">
        <Field data-disabled={disabled}>
          <FieldTitle id="pool-label">Demo pool</FieldTitle>
          <ToggleGroup type="single" value={pool.id} disabled={disabled} aria-labelledby="pool-label" variant="outline"
            className="grid w-full grid-cols-2 items-stretch" onValueChange={(value) => { if (value) setPoolId(value); }}>
            {demoPools.map(({ id, name, built }) => (
              <ToggleGroupItem type="button" key={id} value={id}
                className="h-auto flex-col items-start justify-between gap-2 rounded-xl p-3 text-left whitespace-normal data-[state=on]:border-primary data-[state=on]:ring-2 data-[state=on]:ring-primary/30">
                <span className="text-[0.9375rem]">{name}</span>
                <Badge variant={built.tone}>{built.label}</Badge>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <FieldDescription>
            <Link href={`/hook/${key.hooks}`} className="link text-foreground">Read its verdict</Link>
          </FieldDescription>
        </Field>

        <Field data-disabled={disabled}>
          <FieldTitle id="direction-label">Direction</FieldTitle>
          <ToggleGroup type="single" value={String(zeroForOne)} disabled={disabled} aria-labelledby="direction-label"
            variant="outline" className="grid w-full grid-cols-2" onValueChange={(value) => { if (value) setZeroForOne(value === "true"); }}>
            <ToggleGroupItem type="button" value="true" className="measured">{symbols[0]} <ArrowRight aria-hidden="true" /> {symbols[1]}</ToggleGroupItem>
            <ToggleGroupItem type="button" value="false" className="measured">{symbols[1]} <ArrowRight aria-hidden="true" /> {symbols[0]}</ToggleGroupItem>
          </ToggleGroup>
        </Field>

        <div className="grid gap-5 sm:grid-cols-[1.4fr_1fr]">
          <Field data-disabled={disabled} data-invalid={amountInvalid || short}>
            <FieldLabel htmlFor="amount-in">Amount of {input.symbol}</FieldLabel>
            <Input id="amount-in" value={amount} placeholder="0.0" inputMode="decimal" maxLength={300} className="measured h-14 text-2xl md:text-2xl"
              disabled={disabled} aria-invalid={amountInvalid || short} aria-describedby="amount-help"
              onChange={(event) => setAmount(event.target.value)} />
            {amountInvalid ? <FieldError id="amount-help">Enter a positive amount.</FieldError> : (
              <FieldDescription id="amount-help">
                {balance === undefined ? "Connect a wallet to see your balance."
                  : <>You hold <Amount raw={balance} token={input} />{short && ". Mint some test tokens below"}.</>}
              </FieldDescription>
            )}
          </Field>
          <Field data-disabled={disabled} data-invalid={minimumInvalid}>
            <FieldLabel htmlFor="min-out">Minimum {output.symbol}, optional</FieldLabel>
            <Input id="min-out" value={minOut} placeholder="No minimum" inputMode="decimal" maxLength={300} className="measured h-14"
              disabled={disabled} aria-invalid={minimumInvalid} aria-describedby={minimumInvalid ? "minimum-error" : undefined}
              onChange={(event) => setMinOut(event.target.value)} />
            {minimumInvalid && <FieldError id="minimum-error">Enter a valid amount.</FieldError>}
          </Field>
        </div>

        <Field data-disabled={disabled} data-invalid={limitInvalid} className="rounded-xl border bg-sunken p-4">
          <div className="flex items-center justify-between gap-3">
            <FieldLabel htmlFor="max-cost">Max hook cost, %</FieldLabel>
            <Input id="max-cost" className="measured h-10 w-24 bg-card text-right text-lg md:text-lg" inputMode="decimal" value={limitText} disabled={disabled}
              aria-invalid={limitInvalid} aria-describedby="limit-help" onChange={(event) => setLimitText(event.target.value)} />
          </div>
          <Slider aria-label="Most the hook may cost you, in percent" aria-describedby="limit-help" min={0} max={sliderMaxBps} step={5}
            value={[Math.min(limit ?? 0, sliderMaxBps)]} disabled={disabled} className="py-2"
            onValueChange={([value]) => setLimitText((value / 100).toFixed(2))} />
          {limitInvalid && <FieldError id="limit-help">Enter a percentage from 0 to 100, with at most two decimals.</FieldError>}
          <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1 border-t pt-3" data-threshold aria-live="polite">
            <p id={limitInvalid ? undefined : "limit-help"} className="eyebrow" title={limit === null ? undefined : `${numberFormat.format(limit)} bps`}>Reverts below</p>
            <p className="reading text-2xl font-medium sm:text-3xl">{required === null ? "n/a" : <Amount raw={required} token={output} />}</p>
          </div>
        </Field>

        <section aria-labelledby="preview" className="flex min-w-0 flex-col gap-2">
          <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id="preview" className="text-sm font-medium tracking-normal">Preview</h2>
            <p className="text-xs text-muted-foreground" role="status">
              {loading ? <span className="inline-flex items-center gap-2"><Spinner aria-hidden="true" /> Reading {testnet.name}</span>
                : preview ? <>{testnet.name} block <span className="measured">{numberFormat.format(BigInt(preview.blockNumber))}</span></>
                  : "Preview unavailable"}
            </p>
          </header>
          <dl className="divide-y overflow-hidden rounded-xl border" aria-live="polite">
            <ReceiptRow label="Without the hook">
              {coreOut === null ? "n/a" : <Amount raw={coreOut} token={output} />}
            </ReceiptRow>
            <ReceiptRow label="Quoted with the hook" note={quotedCostBps === null ? undefined : <>hook cost <Cost bps={quotedCostBps} /></>}>
              {quoted === null ? "n/a" : <Amount raw={quoted} token={output} />}
            </ReceiptRow>
          </dl>
          <p className="text-xs text-muted-foreground">CheckedSwap recalculates the limit from the pool state when your swap executes.</p>
        </section>

        <div className="flex flex-col gap-3">
          {isError && <Alert variant="destructive"><AlertTitle>Couldn’t refresh the preview from {testnet.name}</AlertTitle></Alert>}
          {preview?.verdict === "refused" && (
            <Alert variant="destructive">
              <AlertTitle>CheckedSwap refuses this pool</AlertTitle>
              <AlertDescription>The hook’s latest verdict shows it treats senders differently, so the contract reverts before swapping. Pick another demo pool to send a swap.</AlertDescription>
            </Alert>
          )}
          {preview?.verdict === "router-only" && (
            <Alert>
              <AlertTitle>This hook only accepts UniversalRouter</AlertTitle>
              <AlertDescription>CheckedSwap sends your swap through UniversalRouter and still enforces your limit.</AlertDescription>
            </Alert>
          )}
          {preview?.verdict === "unavailable" && <Alert><AlertTitle>The hook’s latest verdict could not be read</AlertTitle></Alert>}
          {!account.isConnected && hasWallet === false && (
            <Alert>
              <AlertTitle>No browser wallet found</AlertTitle>
              <AlertDescription>The preview works without one. To send the swap, open this page in a browser with an Ethereum wallet.</AlertDescription>
            </Alert>
          )}

          {account.isConnected && account.address && (
            <div className="flex items-center justify-between gap-3 text-sm">
              <span>Connected as <span className="measured" title={account.address}>{shortAddress(account.address)}</span></span>
              <Button variant="ghost" size="sm" disabled={disabled} onClick={() => disconnect()}>Disconnect</Button>
            </div>
          )}
          {!account.isConnected && hasWallet && (
            <Button variant="outline" disabled={connecting} onClick={() => connect({ connector: connectors[0] })}>
              {connecting && <Spinner data-icon="inline-start" aria-hidden="true" />}
              {connecting ? "Connecting" : "Connect browser wallet"}
            </Button>
          )}
          {account.isConnected && !onChain && (
            <Button variant="outline" disabled={switching || disabled} onClick={() => switchChain({ chainId })}>
              {switching && <Spinner data-icon="inline-start" aria-hidden="true" />}
              {switching ? "Switching" : `Switch your wallet to ${testnet.name}`}
            </Button>
          )}
          {onChain && (
            <Button variant="outline" disabled={disabled || input.decimals === null} onClick={mint}>
              Mint {numberFormat.format(Number(mintUnits))} test {input.symbol}
            </Button>
          )}
          <Button size="xl" disabled={!canSwap} onClick={submit}>
            {busy && <Spinner data-icon="inline-start" aria-hidden="true" />}
            <span aria-live="polite">{busy ?? "Approve and swap"}</span>
          </Button>

          {transactions.length > 0 && (
            <ul className="flex flex-col divide-y text-sm" aria-live="polite">
              {transactions.map(({ step, hash, status }) => (
                <li key={step} className="flex items-center justify-between gap-3 py-2">
                  <span>{step}: {status.toLowerCase()}</span>
                  <a href={`${testnet.explorer}/tx/${hash}`} target="_blank" rel="noreferrer" className="link measured">{shortAddress(hash)}</a>
                </li>
              ))}
            </ul>
          )}
          {(error || connectError || switchError) && (
            <Alert variant="destructive">
              <AlertTitle>That did not go through</AlertTitle>
              <AlertDescription>{error ?? swapError(connectError ?? switchError)}</AlertDescription>
            </Alert>
          )}
        </div>
      </FieldGroup>
    </div>
  );
}
