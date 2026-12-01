"use client";

import { useState } from "react";
import Link from "next/link";
import { Search, SlidersHorizontal } from "lucide-react";
import { useFetch } from "@/lib/hooks";
import { BandBadge, Badge, DemoTag, EmptyState, ErrorBanner, Spinner } from "@/components/ui";
import { npr, num, pct } from "@/lib/format";
import { download } from "@/lib/api";

export default function OpportunitiesPage() {
  const [q, setQ] = useState("");
  const [band, setBand] = useState("");
  const [sort, setSort] = useState("score");
  const [order, setOrder] = useState("desc");
  const [categoryId, setCategoryId] = useState("");
  const [hideDemo, setHideDemo] = useState(false);
  const params = new URLSearchParams({ sort, order, page_size: "50", include_demo: hideDemo ? "false" : "true" });
  if (q) params.set("q", q);
  if (band) params.set("band", band);
  if (categoryId) params.set("category_id", categoryId);
  const { data, error, loading, reload } = useFetch<any>(`/api/products?${params}`, 15000);
  const { data: catData } = useFetch<any>("/api/categories");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-800">Product Opportunities</h1>
          <p className="text-sm text-slate-500">Ranked by explainable opportunity score — not guaranteed profitability</p>
        </div>
        <button className="btn-secondary" onClick={() => download("/api/reports/export/opportunities.csv", "opportunities.csv")}>Export CSV</button>
      </div>

      <div className="card flex flex-wrap items-center gap-2 p-3">
        <div className="relative min-w-52 flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input className="input pl-9" placeholder="Search products…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="input w-auto" value={band} onChange={(e) => setBand(e.target.value)}>
          <option value="">All bands</option>
          <option value="high">High opportunity (80+)</option>
          <option value="worth_testing">Worth testing (65–79)</option>
          <option value="watchlist">Watchlist (50–64)</option>
          <option value="avoid">Avoid (&lt;50)</option>
        </select>
        <select className="input w-auto" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">All categories</option>
          {(catData?.items || []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className="input w-auto" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="score">Sort: Score</option>
          <option value="margin">Sort: Net margin</option>
          <option value="price">Sort: Nepal price</option>
          <option value="created">Sort: Newest</option>
          <option value="title">Sort: Title</option>
        </select>
        <button className="btn-ghost" onClick={() => setOrder(order === "desc" ? "asc" : "desc")}>
          <SlidersHorizontal className="h-4 w-4" /> {order === "desc" ? "Desc" : "Asc"}
        </button>
        <label className="flex items-center gap-1.5 text-xs text-slate-500">
          <input type="checkbox" checked={hideDemo} onChange={(e) => setHideDemo(e.target.checked)} /> Hide demo data
        </label>
      </div>

      {error && <ErrorBanner message={error} onRetry={reload} />}
      {loading ? <Spinner /> : (data?.items || []).length === 0 ? (
        <div className="card"><EmptyState title="No products match" hint="Import Nepal market observations (CSV or manual entry) and run a scan. Real data only — nothing is fabricated." action={<Link className="btn-secondary mt-2" href="/nepal">Import data</Link>} /></div>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[1000px]">
            <thead className="bg-slate-50"><tr>
              <th className="th">Product</th>
              <th className="th">Nepal price</th>
              <th className="th">China indicative</th>
              <th className="th">Landed / unit</th>
              <th className="th">Sell price</th>
              <th className="th">Net / unit</th>
              <th className="th">Margin</th>
              <th className="th">Score</th>
              <th className="th">Confidence</th>
              <th className="th">Status</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {data.items.map((p: any) => {
                const norm = p.landed_cost?.outputs || {};
                const bm = p.best_match;
                const cn = bm?.supplier_listing;
                return (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="td max-w-72">
                      <Link href={`/opportunities/${p.id}`} className="font-medium text-brand-700 hover:underline">
                        <span className="line-clamp-2">{p.title}</span>
                      </Link>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                        {p.listing_count} listings <DemoTag isDemo={p.is_demo} />
                      </div>
                    </td>
                    <td className="td whitespace-nowrap text-xs">
                      {p.nepal_price_min_npr != null ? npr(p.nepal_price_min_npr) : "Unavailable"}
                      {p.nepal_price_max_npr != null && p.nepal_price_max_npr !== p.nepal_price_min_npr && <div className="text-slate-400">to {npr(p.nepal_price_max_npr)}</div>}
                    </td>
                    <td className="td whitespace-nowrap text-xs">
                      {cn?.indicative_price != null ? `${cn.currency} ${num(cn.indicative_price)}` : "Unavailable"}
                      {cn?.moq && <div className="text-slate-400">MOQ {cn.moq}</div>}
                    </td>
                    <td className="td whitespace-nowrap text-xs">{norm.per_unit_landed_cost_npr != null ? npr(norm.per_unit_landed_cost_npr) : "Unavailable"}</td>
                    <td className="td whitespace-nowrap text-xs">{norm.selling_price_npr ? npr(norm.selling_price_npr) : "Unavailable"}</td>
                    <td className={`td whitespace-nowrap text-xs font-medium ${norm.net_contribution_per_unit_npr > 0 ? "text-emerald-700" : norm.net_contribution_per_unit_npr < 0 ? "text-rose-600" : ""}`}>
                      {norm.net_contribution_per_unit_npr != null ? npr(norm.net_contribution_per_unit_npr) : "Unavailable"}
                    </td>
                    <td className="td text-xs">{pct(norm.net_profit_margin_pct)}</td>
                    <td className="td">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold tabular-nums">{p.opportunity ? p.opportunity.score.toFixed(0) : "—"}</span>
                        <BandBadge band={p.opportunity?.band} />
                      </div>
                    </td>
                    <td className="td text-xs">
                      <div>Demand {p.opportunity ? `${(p.opportunity.data_confidence * 100).toFixed(0)}%` : "—"}</div>
                      <div className="text-slate-400">Match {bm ? `${(bm.overall_confidence * 100).toFixed(0)}%` : "—"}</div>
                    </td>
                    <td className="td"><Badge tone={p.research_status === "deep_research" ? "running" : "pending"}>{p.research_status}</Badge></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="border-t border-slate-100 px-4 py-2 text-xs text-slate-400">{data.total} products</div>
        </div>
      )}
    </div>
  );
}
