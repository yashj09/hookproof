"use client";

import { useActionState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { lookupWallet } from "./lookup";

export function WalletForm({ example }: { example: string }) {
  const [error, action, pending] = useActionState(lookupWallet, "");
  return (
    <form action={action} aria-busy={pending}>
      <FieldGroup>
        <Field data-invalid={Boolean(error)} data-disabled={pending}>
          <FieldLabel htmlFor="wallet" className="text-base font-medium">Check your own swaps</FieldLabel>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="wallet"
              name="wallet"
              type="text"
              placeholder="Wallet address or ENS name"
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="none"
              required
              maxLength={255}
              disabled={pending}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? "wallet-form-error" : "wallet-form-help"}
              className="measured h-12 text-base sm:flex-1"
            />
            <Button type="submit" size="xl" disabled={pending}>
              {pending && <Spinner data-icon="inline-start" aria-hidden="true" />}
              {pending ? "Looking up" : "Check wallet"}
            </Button>
          </div>
          {error
            ? <FieldError id="wallet-form-error">{error}</FieldError>
            : (
              <FieldDescription id="wallet-form-help">
                No wallet? <Link href={example} prefetch={false} className="link text-foreground">Try an example</Link>
              </FieldDescription>
            )}
        </Field>
      </FieldGroup>
    </form>
  );
}
