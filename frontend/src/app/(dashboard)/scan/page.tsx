"use client";

import { useState } from "react";
import Link from "next/link";
import { Pause, Play, Radar, Square, Info } from "lucide-react";
import { useFetch } from "@/lib/hooks";
import { post } from "@/lib/api";
import { Badge, ErrorBanner, Field, ProgressBar, Spinner } from "@/components/ui";
import { ago, dt } from "@/lib/format";

export default function ScanPage() {
  const { data: catData } = useFetch<any>("/api/categories");
  const { data: srcData } = useFetch<any>("/api/sources");
  const { data: settings } = useFetch<any>("/api/settings");
  const { data: scanList, reload } = useFetch<any>("/api/scans?page_size=5", 3000);
  const [selectedCats, setSelectedCats] = useState<number[] | null>(null); // null = all
  const [selectedSrcs, setSelectedSrcs] = useState<string[] | null>(null);
  const [depth, setDepth] = useState("balanced");
  const [threshold, setThreshold] = useState<number | "">("");
  const [maxRequests, setMaxRequests] = useState<number | "">("");
  const [maxRuntime, setMaxRuntime] = useState<number | "">("");
  const [keywordLimit, setKeywordLimit] = useState(3);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const { data: active } = useFetch<any>(activeId ? `/api/scans/${activeId}` : null, 1500);

  const latest = scanList?.items?.[0];
  const shown = active || latest;
  const running = shown && ["pending", "running"].includes(shown.status);

  async function start() {
    setBusy(true); setError("");
    try {
      const limits: any = {};
      if (maxRequests !== "") limits.max_requests = Number(maxRequests);
      if (maxRuntime !== "") limits.max_runtime_seconds = Number(maxRuntime);
      const res = await post<any>("/api/scans", {
        category_ids: selectedCats, source_keys: selectedSrcs, depth,
        deep_threshold: threshold === "" ? undefined : Number(threshold),
        keyword_limit_per_category: keywordLimit,
        resource_limits: Object.keys(limits).length ? limits : undefined,
      });
      setActiveId(res.public_id);
      reload();
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function control(action: "pause" | "resume" | "cancel") {
    if (!shown) return;
    setError("");
    try { await post(`/api/scans/${shown.public_id}/${action}`); reload(); }
    catch (e: any) { setError(e.message); }
  }

  const toggleCat = (id: number) => {
    setSelectedCats((prev) => {
      const all: number[] = (catData?.items || []).map((c: any) => c.id);
      const cur: number[] = prev ?? all;
      const next = cur.includes(id) ? cur.filter((x: number) => x !== id) : [...cur, id];
      return next.length === all.length ? null : next;
    });
  };
  const toggleSrc = (key: string) => {
    setSelectedSrcs((prev) => {
      const all: string[] = (srcData?.items || []).filter((s: any) => s.enabled && !["import"].includes(s.kind)).map((s: any) => s.key);
      const cur: string[] = prev ?? all;
      const next = cur.includes(key) ? cur.filter((x: string) => x !== key) : [...cur, key];
      return next.length === all.length ? null : next;
    });
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-800">Scan Now</h1>
        <p className="text-sm text-slate-500">Manual-trigger research pipeline across all configured sources</p>
      </div>

      {error && <ErrorBanner message={error} />}

      <div className="grid gap-5 xl:grid-cols-5">
        <div className="card space-y-4 p-5 xl:col-span-3">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="label mb-0">Categories</span>
              <button className="text-xs text-brand-600 hover:underline" onClick={() => setSelectedCats(null)}>Select all</button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(catData?.items || []).map((c: any) => {
                const on = selectedCats === null || selectedCats.includes(c.id);
                return (
                  <button key={c.id} onClick={() => toggleCat(c.id)}
                    className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${on ? "border-brand-300 bg-brand-50 text-brand-700" : "border-slate-200 bg-white text-slate-400"}`}>
                    {c.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="label mb-0">Sources</span>
              <button className="text-xs text-brand-600 hover:underline" onClick={() => setSelectedSrcs(null)}>Select all</button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(srcData?.items || []).filter((s: any) => s.kind !== "import").map((s: any) => {
                const on = s.enabled && (selectedSrcs === null || selectedSrcs.includes(s.key));
                return (
                  <button key={s.key} onClick={() => s.enabled && toggleSrc(s.key)} disabled={!s.enabled}
                    className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-40 ${on ? "border-brand-300 bg-brand-50 text-brand-700" : "border-slate-200 bg-white text-slate-400"}`}>
                    {s.name} {s.is_unofficial ? "(unofficial)" : ""}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 flex items-start gap-1.5 text-[11px] text-slate-400">
              <Info className="mt-0.5 h-3 w-3 shrink-0" />
              Sources that are restricted by robots.txt, policy, or network access are reported honestly and never bypassed. CSV-imported data is always analyzed.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Field label="Research depth">
              <select className="input" value={depth} onChange={(e) => setDepth(e.target.value)}>
                <option value="balanced">Balanced (2-level)</option>
                <option value="deep">Deep (all products)</option>
              </select>
            </Field>
            <Field label="Deep threshold" hint={`Default ${settings?.deep_research_threshold ?? 55}`}>
              <input className="input" type="number" min={0} max={100} value={threshold} placeholder={String(settings?.deep_research_threshold ?? 55)} onChange={(e) => setThreshold(e.target.value === "" ? "" : Number(e.target.value))} />
            </Field>
            <Field label="Keywords / category">
              <input className="input" type="number" min={1} max={20} value={keywordLimit} onChange={(e) => setKeywordLimit(Number(e.target.value) || 1)} />
            </Field>
            <Field label="Max requests" hint={`Default ${settings?.resource_limits?.max_requests ?? 500}`}>
              <input className="input" type="number" min={1} value={maxRequests} placeholder={String(settings?.resource_limits?.max_requests ?? 500)} onChange={(e) => setMaxRequests(e.target.value === "" ? "" : Number(e.target.value))} />
            </Field>
            <Field label="Max runtime (s)" hint={`Default ${settings?.resource_limits?.max_runtime_seconds ?? 3600}`}>
              <input className="input" type="number" min={10} value={maxRuntime} placeholder={String(settings?.resource_limits?.max_runtime_seconds ?? 3600)} onChange={(e) => setMaxRuntime(e.target.value === "" ? "" : Number(e.target.value))} />
            </Field>
          </div>

          <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
            <button className="btn-primary" onClick={start} disabled={busy || (running ?? false)}>
              <Radar className="h-4 w-4" /> {busy ? "Starting…" : "Start scan"}
            </button>
            {shown && running && (
              <>
                <button className="btn-secondary" onClick={() => control("pause")}><Pause className="h-4 w-4" /> Pause</button>
                <button className="btn-danger" onClick={() => control("cancel")}><Square className="h-4 w-4" /> Cancel</button>
              </>
            )}
            {shown?.status === "paused" && (
              <>
                <button className="btn-primary" onClick={() => control("resume")}><Play className="h-4 w-4" /> Resume</button>
                <button className="btn-danger" onClick={() => control("cancel")}><Square className="h-4 w-4" /> Cancel</button>
              </>
            )}
          </div>
        </div>

        <div className="card p-5 xl:col-span-2">
          <h2 className="text-sm font-semibold text-slate-700">Live progress</h2>
          {!shown ? (
            <p className="py-8 text-center text-sm text-slate-400">No scan yet. Start one to see real progress.</p>
          ) : (
            <div className="mt-3 space-y-3">
              <div className="flex items-center justify-between">
                <Badge tone={shown.status}>{shown.status}</Badge>
                <span className="text-xs text-slate-400">{shown.public_id?.slice(0, 8)} · {ago(shown.created_at)}</span>
              </div>
              <ProgressBar percent={shown.progress?.percent ?? 0} />
              <div className="text-xs text-slate-500">
                Stage {shown.progress?.stage ?? 0}/10 — {shown.progress?.stage_name ?? "queued"} · {shown.requests_used ?? 0} requests used
              </div>
              <div className="space-y-1.5">
                {(shown.stages || []).map((st: any) => (
                  <div key={st.id} className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-600">{st.stage_no}. {st.name}</span>
                    <span className="flex items-center gap-2">
                      {st.items_total > 0 && <span className="text-slate-400">{st.items_done}/{st.items_total}</span>}
                      <Badge tone={st.status}>{st.status}</Badge>
                    </span>
                  </div>
                ))}
              </div>
              {shown.summary?.sources_restricted_or_failed?.length > 0 && (
                <p className="rounded-lg bg-orange-50 px-3 py-2 text-[11px] text-orange-700">
                  Restricted/failed sources: {shown.summary.sources_restricted_or_failed.join(", ")}. See Live Activity for details.
                </p>
              )}
              <Link href="/activity" className="block text-center text-xs font-medium text-brand-600 hover:underline">Full activity log →</Link>
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="border-b border-slate-100 px-4 py-3"><h2 className="text-sm font-semibold text-slate-700">Recent scans</h2></div>
        <table className="w-full">
          <thead className="bg-slate-50"><tr>
            <th className="th">Scan</th><th className="th">Status</th><th className="th">Started</th>
            <th className="th">Duration</th><th className="th">Products</th><th className="th">High opp.</th><th className="th">Requests</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {(scanList?.items || []).map((s: any) => (
              <tr key={s.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setActiveId(s.public_id)}>
                <td className="td font-mono text-xs">{s.public_id.slice(0, 8)}</td>
                <td className="td"><Badge tone={s.status}>{s.status}</Badge></td>
                <td className="td text-xs">{dt(s.started_at || s.created_at)}</td>
                <td className="td text-xs">{s.duration_seconds ? `${s.duration_seconds}s` : "—"}</td>
                <td className="td">{s.summary?.unique_products ?? "—"}</td>
                <td className="td">{s.summary?.high_opportunity ?? "—"}</td>
                <td className="td text-xs">{s.requests_used}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
