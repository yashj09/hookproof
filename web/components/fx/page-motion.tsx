"use client";

import { useEffect } from "react";

// One observer for the whole app: marks [data-reveal] blocks as shown when they enter the viewport
// (CSS does the animation) and feeds the pointer position to the hovered [data-spotlight] block.
export function PageMotion() {
  useEffect(() => {
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.setAttribute("data-shown", "");
        io.unobserve(entry.target);
      }
    }, { rootMargin: "0px 0px -6% 0px", threshold: 0.04 });

    const scan = () => {
      for (const node of document.querySelectorAll("[data-reveal]:not([data-shown])")) io.observe(node);
    };
    scan();
    // Streamed sections and client navigations add blocks after the first scan.
    const mo = new MutationObserver(scan);
    mo.observe(document.body, { childList: true, subtree: true });

    const onPointer = (event: PointerEvent) => {
      const block = (event.target as Element | null)?.closest?.<HTMLElement>("[data-spotlight]");
      if (!block) return;
      const rect = block.getBoundingClientRect();
      block.style.setProperty("--sx", `${event.clientX - rect.left}px`);
      block.style.setProperty("--sy", `${event.clientY - rect.top}px`);
    };
    document.addEventListener("pointermove", onPointer, { passive: true });

    return () => {
      io.disconnect();
      mo.disconnect();
      document.removeEventListener("pointermove", onPointer);
    };
  }, []);

  return null;
}
