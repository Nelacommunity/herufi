"use client";

import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * `step` moves by that many (wholesale cartons). `editable` lets the shopper type a number, for large
 * wholesale quantities; typed values are rounded to the step and kept within min and max.
 */
export function QuantitySelector({ value, onChange, min = 1, max = 99, step = 1, editable = false, size = "md", className, label = "Quantity" }: {
  value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; editable?: boolean; size?: "sm" | "md"; className?: string; label?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const btn = cn("grid place-items-center rounded-full transition-colors hover:bg-surface-2 disabled:opacity-30 disabled:hover:bg-transparent", size === "sm" ? "h-8 w-8" : "h-11 w-11");
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const commit = () => {
    if (draft == null) return;
    const n = Math.round(Number(draft) / step) * step;
    setDraft(null);
    if (Number.isFinite(n) && n > 0) onChange(clamp(n));
  };
  const width = editable ? (size === "sm" ? "w-14 text-sm" : "w-16") : size === "sm" ? "w-7 text-sm" : "w-9";
  return (
    <div className={cn("inline-flex items-center rounded-full border border-border-strong bg-surface", className)} role="group" aria-label={label}>
      <button type="button" className={btn} onClick={() => onChange(Math.max(min, value - step))} disabled={value <= min} aria-label="Decrease quantity">
        <Minus className={size === "sm" ? "h-3.5 w-3.5" : "h-4 w-4"} />
      </button>
      {editable ? (
        <input inputMode="numeric" aria-label={label} value={draft ?? String(value)}
          onChange={(e) => setDraft(e.target.value.replace(/\D/g, "").slice(0, 6))}
          onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } }}
          className={cn("bg-transparent text-center font-medium tabular-nums outline-none", width)} />
      ) : (
        <span className={cn("text-center font-medium tabular-nums", width)} aria-live="polite">{value}</span>
      )}
      <button type="button" className={btn} onClick={() => onChange(Math.min(max, value + step))} disabled={value + step > max} aria-label="Increase quantity">
        <Plus className={size === "sm" ? "h-3.5 w-3.5" : "h-4 w-4"} />
      </button>
    </div>
  );
}
