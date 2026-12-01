"use client";

import { ReactNode } from "react";
import { AlertTriangle, Inbox, Loader2, X } from "lucide-react";
import { BAND_COLORS, STATUS_COLORS } from "@/lib/format";

export function Badge({ children, tone = "unknown", className = "" }: { children: ReactNode; tone?: string; className?: string }) {
  const color = STATUS_COLORS[tone] || STATUS_COLORS.unknown;
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${color} ${className}`}>
      {children}
    </span>
  );
}

export function BandBadge({ band }: { band: string | null | undefined }) {
  if (!band) return <Badge>Not scored</Badge>;
  const labels: Record<string, string> = { high: "High", worth_testing: "Worth testing", watchlist: "Watchlist", avoid: "Avoid" };
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${BAND_COLORS[band] || BAND_COLORS.avoid}`}>{labels[band] || band}</span>;
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-slate-400 text-sm">
      <Loader2 className="h-4 w-4 animate-spin" /> {label || "Loading…"}
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
      <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
      <div className="flex-1">{message}</div>
      {onRetry && <button onClick={onRetry} className="font-medium underline">Retry</button>}
    </div>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
      <Inbox className="h-8 w-8 text-slate-300" />
      <div className="text-sm font-medium text-slate-600">{title}</div>
      {hint && <div className="text-xs text-slate-400 max-w-md">{hint}</div>}
      {action}
    </div>
  );
}

export function StatCard({ label, value, sub, icon }: { label: string; value: ReactNode; sub?: string; icon?: ReactNode }) {
  return (
    <div className="card p-4 flex items-start justify-between gap-2">
      <div>
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{label}</div>
        <div className="mt-1 text-2xl font-semibold text-slate-800">{value}</div>
        {sub && <div className="mt-0.5 text-xs text-slate-400">{sub}</div>}
      </div>
      {icon && <div className="rounded-lg bg-brand-50 p-2 text-brand-600">{icon}</div>}
    </div>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4 sm:p-8" onClick={onClose}>
      <div className={`card w-full ${wide ? "max-w-3xl" : "max-w-lg"} my-4`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
          <h3 className="text-sm font-semibold text-slate-800">{title}</h3>
          <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button>
        </div>
        <div className="px-5 py-4">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div>
      <label className="label">{label}</label>
      {children}
      {hint && <p className="mt-1 text-[11px] text-slate-400">{hint}</p>}
    </div>
  );
}

export function ProgressBar({ percent, tone = "bg-brand-600" }: { percent: number; tone?: string }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
      <div className={`h-full rounded-full transition-all ${tone}`} style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
    </div>
  );
}

export function Tabs({ tabs, active, onChange }: { tabs: { id: string; label: string }[]; active: string; onChange: (id: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1 border-b border-slate-200">
      {tabs.map((t) => (
        <button key={t.id} onClick={() => onChange(t.id)}
          className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${active === t.id ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Sparkline({ points, width = 160, height = 36, stroke = "#4f46e5" }: { points: number[]; width?: number; height?: number; stroke?: string }) {
  if (!points.length) return <span className="text-xs text-slate-400">No history</span>;
  const min = Math.min(...points), max = Math.max(...points);
  const range = max - min || 1;
  const step = points.length > 1 ? width / (points.length - 1) : width;
  const d = points.map((p, i) => `${i === 0 ? "M" : "L"}${(i * step).toFixed(1)},${(height - 3 - ((p - min) / range) * (height - 6)).toFixed(1)}`).join(" ");
  return (
    <svg width={width} height={height} className="overflow-visible">
      <path d={d} fill="none" stroke={stroke} strokeWidth="1.5" />
      {points.length === 1 && <circle cx={0} cy={height / 2} r={2.5} fill={stroke} />}
    </svg>
  );
}

export function ScoreBar({ score, weight }: { score: number | null; weight: number }) {
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-24 rounded-full bg-slate-200 overflow-hidden">
        <div className={`h-full ${score === null ? "" : score >= 65 ? "bg-emerald-500" : score >= 40 ? "bg-amber-500" : "bg-rose-400"}`}
          style={{ width: `${score ?? 0}%` }} />
      </div>
      <span className="text-xs tabular-nums text-slate-600 w-14">{score === null ? "n/a" : score.toFixed(0)} <span className="text-slate-400">×{weight}</span></span>
    </div>
  );
}

export function DemoTag({ isDemo }: { isDemo?: boolean }) {
  if (!isDemo) return null;
  return <span className="inline-flex items-center rounded border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700" title="Synthetic fixture data — not real market research">DEMO DATA</span>;
}
