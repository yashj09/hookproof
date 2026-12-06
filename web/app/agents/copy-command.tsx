"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";

export function CopyCommand({ label, command }: { label: string; command: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }

  const Icon = status === "copied" ? Check : Copy;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-sm font-medium">{label}</p>
      <div className="flex items-start justify-between gap-2 rounded-xl border bg-sunken p-3">
        <code className="measured min-w-0 self-center text-xs leading-relaxed wrap-anywhere sm:text-sm">{command}</code>
        <Button type="button" size="icon-sm" variant="outline" className="shrink-0" onClick={copy} aria-label={`Copy ${label} command`}>
          <Icon aria-hidden="true" />
        </Button>
      </div>
      <span role="status" className="sr-only">
        {status === "copied" && `${label} command copied.`}
        {status === "failed" && "Copy failed. Select and copy the command manually."}
      </span>
      {status === "failed" && <p className="text-xs text-muted-foreground">Select and copy the command manually.</p>}
    </div>
  );
}
