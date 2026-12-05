"use client";

import { useActionState } from "react";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { lookupWallet } from "./lookup";

export function WalletForm() {
  const [error, action, pending] = useActionState(lookupWallet, "");
  return (
    <form action={action} className="space-y-2.5">
      <Label htmlFor="wallet">Wallet address or ENS name</Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id="wallet"
          name="wallet"
          type="text"
          placeholder="0x… or name.eth"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="none"
          required
          maxLength={255}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? "wallet-form-error" : undefined}
          className="h-11 flex-1 px-3 text-base"
        />
        <Button type="submit" className="h-11 px-5" disabled={pending}>
          {pending ? "Looking up…" : "Check wallet"}
          {pending ? <LoaderCircle className="animate-spin" /> : <ArrowRight />}
        </Button>
      </div>
      {error && <p className="text-sm text-destructive" id="wallet-form-error" role="alert">{error}</p>}
    </form>
  );
}
