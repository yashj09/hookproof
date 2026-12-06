"use client";

import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";

// Runs before first paint so the stored or system theme is applied without a flash.
export const themeScript = `(function(){try{var c=document.documentElement.classList,t=localStorage.getItem("theme");c.toggle("dark",t?t==="dark":matchMedia("(prefers-color-scheme: dark)").matches);c.add("js")}catch(e){}})()`;

export function ThemeToggle() {
  function toggle() {
    const dark = document.documentElement.classList.toggle("dark");
    try {
      localStorage.setItem("theme", dark ? "dark" : "light");
    } catch {
      // Storage can be blocked; the choice then lasts for this page only.
    }
  }

  return (
    <Button type="button" variant="ghost" size="icon-sm" aria-label="Switch between light and dark theme" onClick={toggle}>
      <Sun className="hidden dark:block" aria-hidden="true" />
      <Moon className="dark:hidden" aria-hidden="true" />
    </Button>
  );
}
