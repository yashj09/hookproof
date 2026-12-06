"use client";

/*
Adapted from "Tweenly Hero Background" on 21st.dev (see CREDITS.md): the interactive dot-grid scene,
with the other five scenes removed and colours taken from this project's tokens.

MIT License. Copyright (c) 2026 Manjunath Irukulla

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and
to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of
the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF
CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
IN THE SOFTWARE.
*/
import { useEffect, useRef, type ReactNode } from "react";
import { useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

const LEVELS = 6; // accent-mix levels for dots near the cursor
const FADE = 4; // resting alpha steps used for the ambient shimmer
const NB = FADE + LEVELS;
const TAU = Math.PI * 2;
const RIPPLES = 4;
const RIPPLE_SPEED = 620; // px per second
const RIPPLE_LIFE = 1.6; // seconds
const RIPPLE_WIDTH = 34;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Seeded 2D value noise in the 0..1 range.
function makeNoise(rng: () => number) {
  const perm = new Uint8Array(512);
  const vals = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    perm[i] = i;
    vals[i] = rng();
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i];
  return (x: number, y: number) => {
    const xf = Math.floor(x);
    const yf = Math.floor(y);
    const xi = xf & 255;
    const yi = yf & 255;
    const fx = x - xf;
    const fy = y - yf;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    const a = vals[perm[perm[xi] + yi]];
    const b = vals[perm[perm[xi + 1] + yi]];
    const c = vals[perm[perm[xi] + yi + 1]];
    const d = vals[perm[perm[xi + 1] + yi + 1]];
    const top = a + (b - a) * u;
    return top + (c + (d - c) * u - top) * v;
  };
}

type Rgba = { r: number; g: number; b: number; a: number };

function resolveColor(probe: HTMLElement, value: string, scratch: CanvasRenderingContext2D | null): Rgba {
  probe.style.color = value;
  const computed = getComputedStyle(probe).color;
  if (!scratch) return { r: 128, g: 128, b: 128, a: 1 };
  scratch.clearRect(0, 0, 1, 1);
  scratch.fillStyle = "#808080";
  scratch.fillStyle = computed;
  scratch.fillRect(0, 0, 1, 1);
  const d = scratch.getImageData(0, 0, 1, 1).data;
  return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 };
}

const rgba = (r: number, g: number, b: number, a: number) =>
  `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${Math.max(0, Math.min(1, a)).toFixed(3)})`;

export function HeroBackground({
  color = "var(--foreground)",
  accent = "var(--primary)",
  spacing = 26,
  size = 1.3,
  radius = 190,
  strength = 1,
  opacity = 0.3,
  children,
  className,
}: {
  color?: string;
  accent?: string;
  spacing?: number;
  size?: number;
  radius?: number;
  strength?: number;
  opacity?: number;
  children?: ReactNode;
  className?: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const probeRef = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    const probe = probeRef.current;
    const ctx = canvas?.getContext("2d");
    if (!root || !canvas || !probe || !ctx) return;

    const scratchCanvas = document.createElement("canvas");
    scratchCanvas.width = scratchCanvas.height = 1;
    const scratch = scratchCanvas.getContext("2d", { willReadFrequently: true });
    const noise = makeNoise(mulberry32(7));
    const rip = new Float32Array(RIPPLES * 3);
    for (let i = 0; i < RIPPLES; i++) rip[i * 3 + 2] = -1;
    const pal = new Array<string>(NB).fill("transparent");
    const counts = new Int32Array(NB);

    let w = 0, h = 0, t = 0, n = 0;
    let hx = new Float32Array(0), hy = hx, ox = hx, oy = hx, vx = hx, vy = hx, sc = hx;
    let lv = new Uint8Array(0);
    let px = 0, py = 0, tx = 0, ty = 0, presence = 0, inside = false, rippling = false, rx = 0, ry = 0;
    let raf = 0, last = 0, onScreen = true, colorsDirty = true, nextRipple = 0;

    const refreshColors = () => {
      if (!colorsDirty) return;
      colorsDirty = false;
      const c = resolveColor(probe, color, scratch);
      const a = resolveColor(probe, accent, scratch);
      for (let i = 0; i < FADE; i++) pal[i] = rgba(c.r, c.g, c.b, c.a * opacity * ((i + 1) / FADE));
      for (let k = 0; k < LEVELS; k++) {
        const m = k / (LEVELS - 1);
        pal[FADE + k] = rgba(c.r + (a.r - c.r) * m, c.g + (a.g - c.g) * m, c.b + (a.b - c.b) * m, opacity + (1 - opacity) * m * 0.9);
      }
    };

    const build = () => {
      const cols = Math.ceil(w / spacing) + 1;
      const rows = Math.ceil(h / spacing) + 1;
      n = cols * rows;
      const x0 = (w - (cols - 1) * spacing) / 2;
      const y0 = (h - (rows - 1) * spacing) / 2;
      hx = new Float32Array(n); hy = new Float32Array(n);
      ox = new Float32Array(n); oy = new Float32Array(n);
      vx = new Float32Array(n); vy = new Float32Array(n);
      sc = new Float32Array(n); lv = new Uint8Array(n);
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        hx[j * cols + i] = x0 + i * spacing;
        hy[j * cols + i] = y0 + j * spacing;
      }
    };

    const influence = (x: number, y: number) => {
      if (presence < 0.002) return 0;
      const dx = x - px;
      const dy = y - py;
      const d2 = dx * dx + dy * dy;
      if (d2 >= radius * radius) return 0;
      const k = 1 - Math.sqrt(d2) / radius;
      return k * k * (3 - 2 * k) * presence;
    };

    // Ripple intensity at a point; writes the outward direction to rx / ry.
    const rippleAt = (x: number, y: number) => {
      rx = 0; ry = 0;
      if (!rippling) return 0;
      let s = 0;
      for (let i = 0; i < RIPPLES; i++) {
        const age = rip[i * 3 + 2];
        if (age < 0) continue;
        const dx = x - rip[i * 3];
        const dy = y - rip[i * 3 + 1];
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const off = dist - age * RIPPLE_SPEED;
        if (off > RIPPLE_WIDTH * 3 || off < -RIPPLE_WIDTH * 3) continue;
        const g = Math.exp(-(off * off) / (2 * RIPPLE_WIDTH * RIPPLE_WIDTH)) * (1 - age / RIPPLE_LIFE);
        s += g;
        rx += (dx / dist) * g;
        ry += (dy / dist) * g;
      }
      return s;
    };

    const step = (dt: number) => {
      const follow = 1 - Math.exp(-dt * 16);
      if (inside && presence < 0.02) { px = tx; py = ty; }
      px += (tx - px) * follow;
      py += (ty - py) * follow;
      presence += ((inside ? 1 : 0) - presence) * (1 - Math.exp(-dt * (inside ? 8 : 4)));
      rippling = false;
      for (let i = 0; i < RIPPLES; i++) {
        if (rip[i * 3 + 2] < 0) continue;
        rip[i * 3 + 2] += dt;
        if (rip[i * 3 + 2] > RIPPLE_LIFE) rip[i * 3 + 2] = -1;
        else rippling = true;
      }
      t += dt;

      const push = strength * radius * 0.22;
      const k = 170 * dt;
      const damp = Math.exp(-13 * dt);
      const ease = 1 - Math.exp(-dt * 10);
      const ns = 0.006;
      for (let i = 0; i < n; i++) {
        const x = hx[i];
        const y = hy[i];
        const f = influence(x, y);
        const r = rippleAt(x, y);
        let mx = 0;
        let my = 0;
        if (f > 0) {
          const dx = x - px;
          const dy = y - py;
          const d = Math.sqrt(dx * dx + dy * dy) || 1;
          mx = (dx / d) * f * push;
          my = (dy / d) * f * push;
        }
        if (r > 0) {
          mx += rx * spacing * 0.5 * strength;
          my += ry * spacing * 0.5 * strength;
        }
        vx[i] = (vx[i] + (mx - ox[i]) * k) * damp;
        vy[i] = (vy[i] + (my - oy[i]) * k) * damp;
        ox[i] += vx[i] * dt;
        oy[i] += vy[i] * dt;
        const lit = Math.min(1, (f + r * 0.8) * Math.min(1.4, strength));
        sc[i] += (lit * 1.3 - sc[i]) * ease;
        const ambient = noise(x * ns + t * 0.12, y * ns - t * 0.05);
        lv[i] = lit <= 0.03
          ? 1 + Math.min(2, Math.floor(ambient * 3))
          : FADE + Math.min(LEVELS - 1, 1 + Math.floor(lit * (LEVELS - 1)));
      }
    };

    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      counts.fill(0);
      for (let i = 0; i < n; i++) counts[lv[i]]++;
      for (let p = 0; p < NB; p++) {
        if (!counts[p]) continue;
        ctx.fillStyle = pal[p];
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          if (lv[i] !== p) continue;
          const r = size * (1 + sc[i]);
          const x = hx[i] + ox[i];
          const y = hy[i] + oy[i];
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, TAU);
        }
        ctx.fill();
      }
    };

    const shouldRun = () => !reduced && onScreen && !document.hidden && w > 0 && h > 0;
    const frame = (now: number) => {
      raf = 0;
      if (!shouldRun()) return;
      raf = requestAnimationFrame(frame);
      const dt = last ? Math.min(Math.max((now - last) / 1000, 0.001), 0.05) : 1 / 60;
      last = now;
      refreshColors();
      step(dt);
      draw();
    };
    const start = () => {
      if (raf || !shouldRun()) return;
      last = 0;
      raf = requestAnimationFrame(frame);
    };
    const paintOnce = () => {
      refreshColors();
      step(1 / 60);
      draw();
    };

    const resize = () => {
      const rect = root.getBoundingClientRect();
      const nw = Math.round(rect.width);
      const nh = Math.round(rect.height);
      if (nw === w && nh === h && n) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(nw * dpr));
      canvas.height = Math.max(1, Math.round(nh * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      w = nw;
      h = nh;
      build();
      paintOnce();
      start();
    };

    const onMove = (event: PointerEvent) => {
      const rect = root.getBoundingClientRect();
      tx = event.clientX - rect.left;
      ty = event.clientY - rect.top;
      inside = true;
    };
    const onLeave = () => { inside = false; };
    const onDown = (event: PointerEvent) => {
      onMove(event);
      rip[nextRipple * 3] = tx;
      rip[nextRipple * 3 + 1] = ty;
      rip[nextRipple * 3 + 2] = 0;
      nextRipple = (nextRipple + 1) % RIPPLES;
    };
    // The theme toggle changes the resolved colours without a resize.
    const markDirty = () => {
      colorsDirty = true;
      if (reduced) paintOnce();
    };

    const ro = new ResizeObserver(resize);
    ro.observe(root);
    const io = new IntersectionObserver((entries) => {
      onScreen = entries[entries.length - 1]?.isIntersecting ?? true;
      if (onScreen) start();
    });
    io.observe(root);
    const onVisibility = () => { if (!document.hidden) start(); };
    document.addEventListener("visibilitychange", onVisibility);
    const mo = new MutationObserver(markDirty);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    if (!reduced) {
      root.addEventListener("pointermove", onMove);
      root.addEventListener("pointerdown", onDown);
      root.addEventListener("pointerleave", onLeave);
      root.addEventListener("pointercancel", onLeave);
    }
    resize();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      mo.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      root.removeEventListener("pointermove", onMove);
      root.removeEventListener("pointerdown", onDown);
      root.removeEventListener("pointerleave", onLeave);
      root.removeEventListener("pointercancel", onLeave);
    };
  }, [color, accent, spacing, size, radius, strength, opacity, reduced]);

  return (
    <div ref={rootRef} data-slot="hero-background" className={cn("relative isolate overflow-hidden", className)}>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 [mask-image:radial-gradient(ellipse_85%_80%_at_50%_40%,#000_30%,transparent_100%)]"
      >
        <canvas ref={canvasRef} className="block size-full" />
        <span ref={probeRef} hidden />
      </div>
      {children}
    </div>
  );
}
