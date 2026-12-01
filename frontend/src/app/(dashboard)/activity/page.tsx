"use client";

import { useState } from "react";
import { useFetch } from "@/lib/hooks";
import { Badge, EmptyState, ProgressBar, Spinner, Tabs } from "@/components/ui";
import { dt } from "@/lib/format";

export default function ActivityPage() {
  const { data: scans } = useFetch<any>("/api/scans?page_size=20", 5000);
  const [selected, setSelected] = useState<string | null>(null);
  const activeId = selected || scans?.items?.[0]?.public_id;
  const { data: scan, loading } = useFetch<any>(activeId ? `/api/scans/${activeId}` : null, 2000);
  const [tab, setTab] = useState("stages");

  if (!scans) return <Spinner />;
  if (!scans.items?.length) return (
    <EmptyState title="No research activity yet" hint="Start a scan from the Scan Now page to see live stages, source tasks, and errors here." />
  );

  const tasksBySource: Record<string, any[]> = {};
  (scan?.tasks || []).forEach((t: any) => {
    (tasksBySource[t.source_key] = tasksBySource[t.source_key] || []).push(t);
  });

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-800">Live Research Activity</h1>
        <p className="text-sm text-slate-500">Real job progress, per-source tasks, and isolated failures</p>
      </div>

      <div className="flex flex-wrap gap-2">
        {scans.items.map((s: any) => (
          <button key={s.id} onClick={() => setSelected(s.public_id)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${activeId === s.public_id ? "border-brand-400 bg-brand-50 text-brand-700" : "border-slate-200 bg-white text-slate-500"}`}>
            {s.public_id.slice(0, 8)} <Badge tone={s.status} className="ml-1">{s.status}</Badge>
          </button>
        ))}
      </div>

      {loading && !scan ? <Spinner /> : scan && (
        <>
          <div className="card p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm text-slate-600">
                Stage {scan.progress?.stage ?? 0}/10 — <b>{scan.progress?.stage_name}</b>
              </div>
              <div className="text-xs text-slate-400">
                {scan.requests_used} requests · runner: {scan.runner_mode} · started {dt(scan.started_at)}
              </div>
            </div>
            <div className="mt-2"><ProgressBar percent={scan.progress?.percent ?? 0} /></div>
            {scan.summary && Object.keys(scan.summary).length > 0 && (
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-600 sm:grid-cols-4 lg:grid-cols-6">
                <div>Listings: <b>{scan.summary.products_discovered}</b></div>
                <div>Unique products: <b>{scan.summary.unique_products}</b></div>
                <div>Deep researched: <b>{scan.summary.deep_researched}</b></div>
                <div>Matches: <b>{scan.summary.supplier_matches}</b></div>
                <div>Remaining tasks: <b>{scan.summary.tasks_remaining}</b></div>
                <div>Errors: <b>{scan.summary.errors_logged}</b></div>
              </div>
            )}
          </div>

          <Tabs tabs={[{ id: "stages", label: "Stages" }, { id: "sources", label: "Source tasks" }, { id: "errors", label: `Errors (${scan.errors?.length ?? 0})` }]} active={tab} onChange={setTab} />

          {tab === "stages" && (
            <div className="card divide-y divide-slate-100">
              {(scan.stages || []).map((st: any) => (
                <div key={st.id} className="flex items-center gap-3 px-4 py-3">
                  <div className="w-6 text-center text-xs font-bold text-slate-400">{st.stage_no}</div>
                  <div className="flex-1">
                    <div className="text-sm font-medium text-slate-700">{st.name}</div>
                    {st.detail && Object.keys(st.detail).length > 0 && (
                      <div className="mt-0.5 truncate text-[11px] text-slate-400 font-mono">{JSON.stringify(st.detail).slice(0, 160)}</div>
                    )}
                  </div>
                  {st.items_total > 0 && (
                    <div className="w-28"><ProgressBar percent={(st.items_done / st.items_total) * 100} /></div>
                  )}
                  <Badge tone={st.status}>{st.status}</Badge>
                </div>
              ))}
            </div>
          )}

          {tab === "sources" && (
            <div className="space-y-4">
              {Object.entries(tasksBySource).map(([key, tasks]) => (
                <div key={key} className="card">
                  <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
                    <span className="text-sm font-semibold text-slate-700">{key}</span>
                    <span className="text-xs text-slate-400">
                      {tasks.filter((t) => t.status === "done").length}/{tasks.length} done · {tasks.reduce((a, t) => a + t.items_collected, 0)} items
                    </span>
                  </div>
                  <div className="max-h-64 overflow-y-auto">
                    <table className="w-full">
                      <thead className="bg-slate-50 sticky top-0"><tr>
                        <th className="th">Keyword</th><th className="th">Stage</th><th className="th">Status</th>
                        <th className="th">Items</th><th className="th">Attempts</th><th className="th">Page</th><th className="th">Last error</th>
                      </tr></thead>
                      <tbody className="divide-y divide-slate-100">
                        {tasks.map((t: any) => (
                          <tr key={t.id}>
                            <td className="td text-xs">{t.keyword}</td>
                            <td className="td text-xs">{t.stage}</td>
                            <td className="td"><Badge tone={t.status}>{t.status}</Badge></td>
                            <td className="td text-xs">{t.items_collected}</td>
                            <td className="td text-xs">{t.attempts}</td>
                            <td className="td text-xs">{t.cursor?.page ?? "—"}</td>
                            <td className="td max-w-64 truncate text-xs text-rose-600" title={t.last_error || ""}>{t.last_error || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === "errors" && (
            <div className="card divide-y divide-slate-100">
              {(scan.errors || []).length === 0 && <p className="px-4 py-8 text-center text-sm text-slate-400">No errors recorded.</p>}
              {(scan.errors || []).map((e: any) => (
                <div key={e.id} className="px-4 py-3">
                  <div className="flex items-center gap-2 text-xs">
                    <Badge tone="failed">{e.source_key || "orchestrator"}</Badge>
                    <span className="text-slate-400">{e.stage}</span>
                    <span className="ml-auto text-slate-400">{dt(e.created_at)}</span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap break-words font-mono text-[11px] text-rose-700">{e.message}</p>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
