"use client";

import Link from "next/link";
import { Boxes, Factory, GitCompareArrows, Radar, ShieldAlert, Trophy, Search, Plug } from "lucide-react";
import { useFetch } from "@/lib/hooks";
import { Badge, BandBadge, DemoTag, EmptyState, ErrorBanner, Spinner, StatCard } from "@/components/ui";
import { ago, dt, npr } from "@/lib/format";

export default function OverviewPage() {
  const { data, error, loading, reload } = useFetch<any>("/api/dashboard/overview", 10000);
  const { data: meta } = useFetch<any>("/api/meta");

  if (loading) return <Spinner />;
  if (error) return <ErrorBanner message={error} onRetry={reload} />;
  const c = data?.counts || {};
  const scan = data?.latest_scan;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-800">Overview</h1>
          <p className="text-sm text-slate-500">China → Nepal import research at a glance</p>
        </div>
        <Link href="/scan" className="btn-primary"><Radar className="h-4 w-4" /> Scan Now</Link>
      </div>

      {meta && (
        <div className="flex flex-wrap gap-2 text-[11px] text-slate-500">
          <span className="rounded-full bg-white border border-slate-200 px-2.5 py-1">Runner: <b>{meta.task_runner}</b></span>
          <span className="rounded-full bg-white border border-slate-200 px-2.5 py-1">DB: <b>{meta.database}</b></span>
          <span className="rounded-full bg-white border border-slate-200 px-2.5 py-1">AI: <b>{meta.ai?.enabled ? meta.ai.model : "disabled (deterministic mode)"}</b></span>
          <span className="rounded-full bg-white border border-slate-200 px-2.5 py-1">Public scraping: <b>{meta.public_scraping_enabled ? "enabled" : "policy-disabled"}</b></span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Products" value={c.products ?? 0} sub={`${c.listings ?? 0} listings`} icon={<Boxes className="h-4 w-4" />} />
        <StatCard label="Deep researched" value={c.deep_researched ?? 0} icon={<Search className="h-4 w-4" />} />
        <StatCard label="Supplier matches" value={c.supplier_matches ?? 0} sub={`${c.suppliers ?? 0} suppliers`} icon={<GitCompareArrows className="h-4 w-4" />} />
        <StatCard label="High opportunity" value={c.high_opportunity ?? 0} icon={<Trophy className="h-4 w-4" />} />
        <StatCard label="Need verification" value={c.needs_verification ?? 0} icon={<ShieldAlert className="h-4 w-4" />} />
        <StatCard label="Latest scan" value={scan ? <Badge tone={scan.status}>{scan.status}</Badge> : "None"} sub={scan ? ago(scan.created_at) : "Run your first scan"} icon={<Radar className="h-4 w-4" />} />
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <div className="card xl:col-span-2">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <h2 className="text-sm font-semibold text-slate-700">Top opportunities</h2>
            <Link href="/opportunities" className="text-xs font-medium text-brand-600 hover:underline">View all →</Link>
          </div>
          {(data?.top_opportunities || []).length === 0 ? (
            <EmptyState title="No scored products yet"
              hint="Import real observations via CSV or run a scan against permitted sources. Nothing is fabricated — the dashboard stays empty until real data arrives."
              action={<Link href="/nepal" className="btn-secondary mt-2">Import data</Link>} />
          ) : (
            <div className="divide-y divide-slate-100">
              {data.top_opportunities.map((p: any) => (
                <Link key={p.id} href={`/opportunities/${p.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-xs font-bold text-slate-500">
                    {p.opportunity ? p.opportunity.score.toFixed(0) : "—"}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-slate-700">{p.title} <DemoTag isDemo={p.is_demo} /></div>
                    <div className="text-xs text-slate-400">
                      Nepal {npr(p.nepal_price_min_npr)}{p.nepal_price_max_npr && p.nepal_price_max_npr !== p.nepal_price_min_npr ? `–${npr(p.nepal_price_max_npr)}` : ""} · {p.listing_count} listings
                    </div>
                  </div>
                  <BandBadge band={p.opportunity?.band} />
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-5">
          <div className="card">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <h2 className="text-sm font-semibold text-slate-700">Source health</h2>
              <Link href="/sources" className="text-xs font-medium text-brand-600 hover:underline">Manage →</Link>
            </div>
            <div className="divide-y divide-slate-100">
              {(data?.source_health || []).map((s: any) => (
                <div key={s.id} className="flex items-center justify-between gap-2 px-4 py-2">
                  <div className="flex items-center gap-2 text-sm text-slate-600">
                    <Plug className="h-3.5 w-3.5 text-slate-300" />
                    <span className="truncate">{s.name}</span>
                    {s.is_unofficial && <span className="text-[9px] uppercase text-amber-600 font-bold">unofficial</span>}
                  </div>
                  <Badge tone={s.enabled ? s.access_status : "skipped"}>{s.enabled ? s.access_status : "disabled"}</Badge>
                </div>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="border-b border-slate-100 px-4 py-3">
              <h2 className="text-sm font-semibold text-slate-700">Recent price observations</h2>
            </div>
            {(data?.recent_price_observations || []).length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-slate-400">No recent observations.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {data.recent_price_observations.slice(0, 6).map((h: any, i: number) => (
                  <div key={i} className="px-4 py-2">
                    <div className="truncate text-xs font-medium text-slate-600">{h.title}</div>
                    <div className="flex justify-between text-[11px] text-slate-400">
                      <span>{npr(h.price_npr)} · {h.source_key}</span>
                      <span>{dt(h.observed_at)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
