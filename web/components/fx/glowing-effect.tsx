"use client";

// Adapted from "Glowing Effect" by Aceternity on 21st.dev (see CREDITS.md).
// The structure and pointer tracking are theirs; the gradient uses this project's tokens.
import { memo, useCallback, useEffect, useRef } from "react";
import { animate } from "motion/react";
import { cn } from "@/lib/utils";

interface GlowingEffectProps {
  inactiveZone?: number;
  proximity?: number;
  spread?: number;
  className?: string;
  disabled?: boolean;
  movementDuration?: number;
  borderWidth?: number;
}

const gradient = `radial-gradient(circle, var(--primary) 10%, transparent 20%),
  radial-gradient(circle at 40% 40%, var(--loss) 5%, transparent 15%),
  radial-gradient(circle at 60% 60%, var(--match) 10%, transparent 20%),
  repeating-conic-gradient(
    from 236.84deg at 50% 50%,
    var(--primary) 0%,
    var(--loss) calc(25% / var(--repeating-conic-gradient-times)),
    var(--primary) calc(50% / var(--repeating-conic-gradient-times)),
    var(--match) calc(75% / var(--repeating-conic-gradient-times)),
    var(--primary) calc(100% / var(--repeating-conic-gradient-times))
  )`;

export const GlowingEffect = memo(function GlowingEffect({
  inactiveZone = 0.01,
  proximity = 72,
  spread = 42,
  className,
  movementDuration = 1.6,
  borderWidth = 2,
  disabled = false,
}: GlowingEffectProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const lastPosition = useRef({ x: 0, y: 0 });
  const frame = useRef(0);

  const handleMove = useCallback((event?: { x: number; y: number }) => {
    if (!containerRef.current) return;
    if (frame.current) cancelAnimationFrame(frame.current);

    frame.current = requestAnimationFrame(() => {
      const element = containerRef.current;
      if (!element) return;
      const { left, top, width, height } = element.getBoundingClientRect();
      const mouseX = event?.x ?? lastPosition.current.x;
      const mouseY = event?.y ?? lastPosition.current.y;
      if (event) lastPosition.current = { x: mouseX, y: mouseY };

      const center = [left + width * 0.5, top + height * 0.5];
      const distance = Math.hypot(mouseX - center[0], mouseY - center[1]);
      if (distance < 0.5 * Math.min(width, height) * inactiveZone) {
        element.style.setProperty("--active", "0");
        return;
      }

      const active = mouseX > left - proximity && mouseX < left + width + proximity &&
        mouseY > top - proximity && mouseY < top + height + proximity;
      element.style.setProperty("--active", active ? "1" : "0");
      if (!active) return;

      const current = parseFloat(element.style.getPropertyValue("--start")) || 0;
      const target = (180 * Math.atan2(mouseY - center[1], mouseX - center[0])) / Math.PI + 90;
      const diff = ((target - current + 180) % 360) - 180;
      animate(current, current + diff, {
        duration: movementDuration,
        ease: [0.16, 1, 0.3, 1],
        onUpdate: (value) => element.style.setProperty("--start", String(value)),
      });
    });
  }, [inactiveZone, proximity, movementDuration]);

  useEffect(() => {
    if (disabled || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const onScroll = () => handleMove();
    const onPointer = (event: PointerEvent) => handleMove(event);
    window.addEventListener("scroll", onScroll, { passive: true });
    document.body.addEventListener("pointermove", onPointer, { passive: true });
    return () => {
      if (frame.current) cancelAnimationFrame(frame.current);
      window.removeEventListener("scroll", onScroll);
      document.body.removeEventListener("pointermove", onPointer);
    };
  }, [handleMove, disabled]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      style={{
        "--spread": spread,
        "--start": "0",
        "--active": "0",
        "--glowingeffect-border-width": `${borderWidth}px`,
        "--repeating-conic-gradient-times": "5",
        "--gradient": gradient,
      } as React.CSSProperties}
      className={cn("pointer-events-none absolute inset-0 rounded-[inherit]", className)}
    >
      <div
        className={cn(
          "rounded-[inherit]",
          'after:absolute after:inset-[calc(-1*var(--glowingeffect-border-width))] after:rounded-[inherit] after:content-[""]',
          "after:[border:var(--glowingeffect-border-width)_solid_transparent]",
          "after:[background:var(--gradient)] after:[background-attachment:fixed]",
          "after:opacity-[var(--active)] after:transition-opacity after:duration-300",
          "after:[mask-clip:padding-box,border-box]",
          "after:[mask-composite:intersect]",
          "after:[mask-image:linear-gradient(#0000,#0000),conic-gradient(from_calc((var(--start)-var(--spread))*1deg),#00000000_0deg,#fff,#00000000_calc(var(--spread)*2deg))]",
        )}
      />
    </div>
  );
});
