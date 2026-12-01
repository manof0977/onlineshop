"use client";

import { useState } from "react";
import { Info } from "lucide-react";
import { useFetch } from "@/lib/hooks";
import { Badge, DemoTag, EmptyState, Spinner, Tabs } from "@/components/ui";
import CsvImport from "@/components/CsvImport";
import { dt, num } from "@/lib/format";

export default function TrendsPage() {
  const [keyword, setKeyword] = useState("");
  const { data, reload, loading } = useFetch<any>(`/api/trends${keyword ? `?keyword=${encodeURIComponent(keyword)}` : ""}`, 30000);
  const [tab, setTab] = useState("observations");

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-800">Google Trends</h1>
        <p className="text-sm text-slate-500">Relative search interest for Nepal (region NP)</p>
      </div>

      <div className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-800">
        <Info className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <b>Important:</b> Trends values are relative interest scores (0–100), not absolute search volumes or sales quantities.
          The live connector is <b>unofficial</b> (Google has no general public Trends API) and may fail when Google changes its endpoints.
          The reliable, permitted path is importing CSV exports from trends.google.com (Explore → download).
        </div>
      </div>

      <Tabs active={tab} onChange={setTab} tabs={[{ id: "observations", label: `Observations (${data?.total ?? 0})` }, { id: "import", label: "Import CSV export" }]} />

      {tab === "import" && (
        <div className="card p-5">
          <CsvImport importType="trends" onImported={reload} title="Import Google Trends 'Interest over time' CSV" />
          <p className="mt-3 text-[11px] text-slate-400">
            Download a CSV from Google Trends (set region to Nepal, timeframe to 12 months) and upload it here.
            Each keyword column becomes a trend series; direction (rising/stable/declining) and seasonality are computed deterministically from the imported points.
          </p>
        </div>
      )}

      {tab === "observations" && (
        <>
          <div className="card p-3">
            <input className="input max-w-64" placeholder="Filter keyword…" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
          </div>
          {loading ? <Spinner /> : (data?.items || []).length === 0 ? (
            <div className="card"><EmptyState title="No trend observations yet" hint="Run a scan (the unofficial connector will report honestly if unreachable) or import a Google Trends CSV export." /></div>
          ) : (
            <div className="card overflow-x-auto">
              <table className="w-full min-w-[700px]">
                <thead className="bg-slate-50"><tr>
                  <th className="th">Keyword</th><th className="th">Region</th><th className="th">Interest</th><th className="th">Direction</th>
                  <th className="th">Seasonal</th><th className="th">Timeframe</th><th className="th">Source</th><th className="th">Observed</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map((t: any) => (
                    <tr key={t.id}>
                      <td className="td text-sm font-medium">{t.keyword_text} <DemoTag isDemo={t.is_demo} /></td>
                      <td className="td text-xs">{t.region}</td>
                      <td className="td">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-20 rounded-full bg-slate-200 overflow-hidden">
                            <div className="h-full bg-brand-500" style={{ width: `${t.interest ?? 0}%` }} />
                          </div>
                          <span className="text-xs tabular-nums">{num(t.interest, 0)}</span>
                        </div>
                      </td>
                      <td className="td"><Badge tone={t.direction === "rising" ? "ok" : t.direction === "declining" ? "failed" : "pending"}>{t.direction || "unknown"}</Badge></td>
                      <td className="td text-xs">{t.is_seasonal ? "yes" : "no"}</td>
                      <td className="td text-xs">{t.timeframe}</td>
                      <td className="td text-xs">{t.source_name} {t.is_unofficial && <Badge tone="restricted">unofficial</Badge>}</td>
                      <td className="td text-xs">{dt(t.observed_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
