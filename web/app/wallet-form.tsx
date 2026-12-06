"use client";

import { useActionState } from "react";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { lookupWallet } from "./lookup";

export function WalletForm() {
  const [error, action, pending] = useActionState(lookupWallet, "");
  return (
    <form action={action} aria-busy={pending}>
      <FieldGroup className="gap-3">
        <Field data-invalid={Boolean(error)} data-disabled={pending}>
          <FieldLabel htmlFor="wallet">Wallet address or ENS name</FieldLabel>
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
            disabled={pending}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "wallet-form-error" : undefined}
            className="h-9"
          />
          {error && <FieldError id="wallet-form-error">{error}</FieldError>}
        </Field>
        <Button type="submit" size="lg" disabled={pending} className="self-start">
          {pending ? "Looking up…" : "Check wallet"}
          {pending ? <Spinner data-icon="inline-end" aria-hidden="true" /> : <ArrowRight data-icon="inline-end" aria-hidden="true" />}
        </Button>
      </FieldGroup>
    </form>
  );
}
