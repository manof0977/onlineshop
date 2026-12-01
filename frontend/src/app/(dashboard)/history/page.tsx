"use client";

import { useState } from "react";
import Link from "next/link";
import { useFetch } from "@/lib/hooks";
import { EmptyState, Sparkline, Spinner } from "@/components/ui";
import { dt, npr } from "@/lib/format";

export default function HistoryPage() {
  const { data: products, loading } = useFetch<any>("/api/products?page_size=50&sort=created", 30000);
  const [selected, setSelected] = useState<number | null>(null);
  const activeId = selected ?? products?.items?.[0]?.id;
  const { data: history } = useFetch<any>(activeId ? `/api/products/${activeId}/history` : null);
  const active = products?.items?.find((p: any) => p.id === activeId);

  const pricePoints = (history?.price_history || []).slice().reverse().map((h: any) => h.price_npr).filter((x: any) => x != null);
  const reviewPoints = (history?.review_history || []).slice().reverse().map((h: any) => h.review_count).filter((x: any) => x != null);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-800">Price History</h1>
        <p className="text-sm text-slate-500">Append-only observations — prices, availability, positions, reviews</p>
      </div>
      {loading ? <Spinner /> : (products?.items || []).length === 0 ? (
        <div className="card"><EmptyState title="No products to show history for" hint="Import or collect listings first; every change is preserved as a historical observation." /></div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-4">
          <div className="card max-h-[36rem] overflow-y-auto lg:col-span-1">
            {products.items.map((p: any) => (
              <button key={p.id} onClick={() => setSelected(p.id)}
                className={`block w-full border-b border-slate-50 px-3 py-2.5 text-left text-xs hover:bg-slate-50 ${activeId === p.id ? "bg-brand-50" : ""}`}>
                <div className="line-clamp-2 font-medium text-slate-700">{p.title}</div>
                <div className="mt-0.5 text-slate-400">{npr(p.nepal_price_min_npr)} · {p.listing_count} listings</div>
              </button>
            ))}
          </div>
          <div className="space-y-4 lg:col-span-3">
            {active && <Link href={`/opportunities/${active.id}`} className="text-sm font-semibold text-brand-700 hover:underline">{active.title} →</Link>}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="card p-4">
                <div className="text-sm font-semibold text-slate-700">Price trend</div>
                <div className="mt-3"><Sparkline points={pricePoints} width={300} height={64} /></div>
                <div className="mt-1 text-[11px] text-slate-400">{pricePoints.length} observations</div>
              </div>
              <div className="card p-4">
                <div className="text-sm font-semibold text-slate-700">Review count trend</div>
                <div className="mt-3"><Sparkline points={reviewPoints} width={300} height={64} stroke="#059669" /></div>
                <div className="mt-1 text-[11px] text-slate-400">popularity signal — not units sold</div>
              </div>
            </div>
            <div className="card overflow-x-auto">
              <table className="w-full min-w-[600px]">
                <thead className="bg-slate-50"><tr>
                  <th className="th">Observed</th><th className="th">Price</th><th className="th">Original</th>
                  <th className="th">Availability</th><th className="th">Position</th><th className="th">Seller</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {(history?.price_history || []).map((h: any) => (
                    <tr key={h.id}>
                      <td className="td text-xs">{dt(h.observed_at)}</td>
                      <td className="td text-xs font-medium">{npr(h.price_npr)}</td>
                      <td className="td text-xs">{h.original_price_npr != null ? npr(h.original_price_npr) : "—"}</td>
                      <td className="td text-xs">{h.availability || "—"}</td>
                      <td className="td text-xs">{h.search_position ?? "—"}</td>
                      <td className="td text-xs">{h.seller_name || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {(history?.price_history || []).length === 0 && <p className="py-8 text-center text-sm text-slate-400">No price observations recorded yet.</p>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
