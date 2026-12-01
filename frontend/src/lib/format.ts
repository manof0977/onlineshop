export function npr(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined) return "Unavailable";
  return `NPR ${v.toLocaleString("en-IN", { maximumFractionDigits: digits, minimumFractionDigits: 0 })}`;
}

export function num(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined) return "Unavailable";
  return v.toLocaleString("en-US", { maximumFractionDigits: digits });
}

export function pct(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined) return "Unavailable";
  return `${v.toFixed(digits)}%`;
}

export function dt(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("en-GB", {
      timeZone: "Asia/Kathmandu", day: "2-digit", month: "short", year: "numeric",
      hour: "2-digit", minute: "2-digit",
    });
  } catch { return iso; }
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return "never";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export const BAND_LABELS: Record<string, string> = {
  high: "High opportunity", worth_testing: "Worth testing", watchlist: "Watchlist", avoid: "Avoid",
};

export const BAND_COLORS: Record<string, string> = {
  high: "bg-emerald-100 text-emerald-800 border-emerald-200",
  worth_testing: "bg-sky-100 text-sky-800 border-sky-200",
  watchlist: "bg-amber-100 text-amber-800 border-amber-200",
  avoid: "bg-slate-100 text-slate-600 border-slate-200",
};

export const STATUS_COLORS: Record<string, string> = {
  ok: "bg-emerald-100 text-emerald-800 border-emerald-200",
  completed: "bg-emerald-100 text-emerald-800 border-emerald-200",
  done: "bg-emerald-100 text-emerald-800 border-emerald-200",
  running: "bg-sky-100 text-sky-800 border-sky-200",
  pending: "bg-slate-100 text-slate-600 border-slate-200",
  paused: "bg-amber-100 text-amber-800 border-amber-200",
  partial: "bg-amber-100 text-amber-800 border-amber-200",
  restricted: "bg-orange-100 text-orange-800 border-orange-200",
  unavailable: "bg-orange-100 text-orange-800 border-orange-200",
  failed: "bg-rose-100 text-rose-800 border-rose-200",
  error: "bg-rose-100 text-rose-800 border-rose-200",
  cancelled: "bg-slate-100 text-slate-500 border-slate-200",
  skipped: "bg-slate-100 text-slate-500 border-slate-200",
  unknown: "bg-slate-100 text-slate-500 border-slate-200",
  strong: "bg-emerald-100 text-emerald-800 border-emerald-200",
  possible: "bg-sky-100 text-sky-800 border-sky-200",
  weak: "bg-amber-100 text-amber-800 border-amber-200",
  not_match: "bg-rose-100 text-rose-700 border-rose-200",
  verified: "bg-emerald-100 text-emerald-800 border-emerald-200",
  negotiated: "bg-sky-100 text-sky-800 border-sky-200",
  indicative: "bg-amber-100 text-amber-800 border-amber-200",
  observed: "bg-sky-100 text-sky-800 border-sky-200",
  estimated: "bg-violet-100 text-violet-800 border-violet-200",
  unverified: "bg-slate-100 text-slate-600 border-slate-200",
};
