"use client";

import { useState } from "react";
import { FileDown, FileSpreadsheet, Plus } from "lucide-react";
import { useFetch } from "@/lib/hooks";
import { download, post } from "@/lib/api";
import { Badge, BandBadge, DemoTag, EmptyState, Spinner } from "@/components/ui";
import { dt, npr, pct } from "@/lib/format";

export default function ReportsPage() {
  const { data: reports, reload, loading } = useFetch<any>("/api/reports", 20000);
  const [selected, setSelected] = useState<number | null>(null);
  const activeId = selected ?? reports?.items?.[0]?.id;
  const { data: report } = useFetch<any>(activeId ? `/api/reports/${activeId}` : null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  async function generate() {
    setBusy(true); setMsg("");
    try { const r = await post<any>("/api/reports/generate"); await reload(); setSelected(r.id); }
    catch (e: any) { setMsg(e.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-800">Reports</h1>
          <p className="text-sm text-slate-500">Research summaries built only from stored, provenance-tracked records</p>
        </div>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={() => download("/api/reports/export/opportunities.csv", "opportunities.csv")}><FileDown className="h-4 w-4" /> Opportunities CSV</button>
          <button className="btn-primary" onClick={generate} disabled={busy}><Plus className="h-4 w-4" /> Generate report</button>
        </div>
      </div>
      {msg && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{msg}</p>}

      {loading ? <Spinner /> : (reports?.items || []).length === 0 ? (
        <div className="card"><EmptyState title="No reports yet" hint="Reports are generated automatically when a scan completes, or manually with the button above." /></div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {reports.items.map((r: any) => (
              <button key={r.id} onClick={() => setSelected(r.id)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${activeId === r.id ? "border-brand-400 bg-brand-50 text-brand-700" : "border-slate-200 bg-white text-slate-500"}`}>
                {r.title} · {dt(r.created_at)}
              </button>
            ))}
          </div>

          {report && (
            <div className="space-y-4">
              <div className="card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-700">{report.title}</h2>
                  <button className="btn-secondary text-xs" onClick={() => download(`/api/reports/${report.id}/export.xlsx`, `report-${report.id}.xlsx`)}>
                    <FileSpreadsheet className="h-3.5 w-3.5" /> Export Excel
                  </button>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-600 sm:grid-cols-4">
                  <div>Listings: <b>{report.content?.summary?.products_discovered ?? "—"}</b></div>
                  <div>Unique products: <b>{report.content?.summary?.unique_products ?? "—"}</b></div>
                  <div>Supplier matches: <b>{report.content?.summary?.supplier_matches ?? "—"}</b></div>
                  <div>High opportunity: <b>{report.content?.summary?.high_opportunity ?? "—"}</b></div>
                </div>
                {(report.content?.summary?.sources_restricted_or_failed || []).length > 0 && (
                  <p className="mt-2 rounded bg-orange-50 px-2 py-1 text-[11px] text-orange-700">
                    Restricted/failed sources: {report.content.summary.sources_restricted_or_failed.join(", ")}
                  </p>
                )}
              </div>

              <div className="card overflow-x-auto">
                <table className="w-full min-w-[900px]">
                  <thead className="bg-slate-50"><tr>
                    <th className="th">Product</th><th className="th">Score</th><th className="th">Nepal price</th>
                    <th className="th">China match</th><th className="th">Indicative</th><th className="th">Landed/unit</th>
                    <th className="th">Margin</th><th className="th">Missing</th>
                  </tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {(report.content?.opportunities || []).map((o: any) => (
                      <tr key={o.product_id}>
                        <td className="td max-w-64 text-xs font-medium">{o.product} <DemoTag isDemo={o.is_demo} /></td>
                        <td className="td"><div className="flex items-center gap-1.5"><b>{o.score?.toFixed(0)}</b><BandBadge band={o.band} /></div></td>
                        <td className="td text-xs">{o.nepal_price_range_npr ? `${npr(o.nepal_price_range_npr[0])}–${npr(o.nepal_price_range_npr[1])}` : "Unavailable"}</td>
                        <td className="td text-xs">{o.china_match ? <><Badge tone={o.china_match.classification}>{o.china_match.classification}</Badge> {o.china_match.supplier}</> : "Unavailable"}</td>
                        <td className="td text-xs">{o.china_match?.indicative_price != null ? `${o.china_match.currency} ${o.china_match.indicative_price}` : "Unavailable"}</td>
                        <td className="td text-xs">{o.landed_cost?.per_unit_npr != null ? npr(o.landed_cost.per_unit_npr) : "Unavailable"}</td>
                        <td className="td text-xs">{pct(o.landed_cost?.net_margin_pct)}</td>
                        <td className="td max-w-40 text-[10px] text-slate-400">{(o.missing_inputs || []).join(", ") || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="card p-4">
                <div className="text-sm font-semibold text-slate-700">Disclaimers & data quality</div>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-500">
                  {(report.content?.disclaimers || []).map((d: string, i: number) => <li key={i}>{d}</li>)}
                </ul>
              </div>

              {(report.content?.source_failures || []).length > 0 && (
                <div className="card p-4">
                  <div className="text-sm font-semibold text-slate-700">Source failures (isolated, non-fatal)</div>
                  <div className="mt-2 max-h-48 space-y-1 overflow-y-auto">
                    {report.content.source_failures.slice(0, 20).map((f: any, i: number) => (
                      <p key={i} className="text-[11px] text-slate-500"><Badge tone="failed">{f.source || "system"}</Badge> {f.message?.slice(0, 160)}</p>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
