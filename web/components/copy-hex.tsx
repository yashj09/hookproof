"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { shortAddress } from "@/lib/format";

export function CopyHex({ value, label, href, newTab }: {
  value: string;
  label: string;
  href?: string;
  newTab?: boolean;
}) {
  const [status, setStatus] = useState<"copied" | "failed" | null>(null);
  const external = href?.startsWith("https://");
  const text = <span className="font-mono text-xs">{shortAddress(value)}</span>;

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }

  return (
    <span className="inline-flex max-w-full items-center gap-1">
      {href ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Link href={href} prefetch={false} target={newTab ? "_blank" : undefined} rel={newTab ? "noreferrer" : undefined}
              className="inline-flex min-h-6 items-center gap-1 text-primary hover:underline"
              aria-label={`${label} ${value}${external ? " on Basescan" : ""}`}>
              {text}
              {external && <ArrowUpRight className="size-3.5" aria-hidden="true" />}
            </Link>
          </TooltipTrigger>
          <TooltipContent className="break-all">{value}</TooltipContent>
        </Tooltip>
      ) : <span title={value}>{text}</span>}
      <Tooltip onOpenChange={(open) => { if (!open) setStatus(null); }}>
        <TooltipTrigger asChild>
          <Button type="button" size="icon-xs" variant="ghost" aria-label={`Copy ${label}`} onClick={copy}>
            {status === "copied" ? <Check data-icon="inline-start" aria-hidden="true" /> : <Copy data-icon="inline-start" aria-hidden="true" />}
          </Button>
        </TooltipTrigger>
        <TooltipContent className="flex flex-col items-start break-all">
          {status === "copied" ? "Copied" : status === "failed" ? "Copy unavailable" : `Copy ${label}`}
          <code>{value}</code>
        </TooltipContent>
      </Tooltip>
      <span className="sr-only" role="status">
        {status === "copied" ? `${label} copied` : status === "failed" ? `Couldn’t copy ${label}` : ""}
      </span>
    </span>
  );
}
