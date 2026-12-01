"use client";

import { useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { useFetch } from "@/lib/hooks";
import { post } from "@/lib/api";
import { Badge, DemoTag, EmptyState, Spinner } from "@/components/ui";
import { num } from "@/lib/format";

export default function MatchingPage() {
  const { data: products, reload, loading } = useFetch<any>("/api/products?page_size=100&sort=score", 20000);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [msg, setMsg] = useState("");

  async function rematch(id: number) {
    setBusyId(id); setMsg("");
    try {
      const res = await post<any>(`/api/products/${id}/rematch`);
      setMsg(`Product #${id}: ${res.matches} candidate matches after re-run.`);
      reload();
    } catch (e: any) { setMsg(e.message); }
    finally { setBusyId(null); }
  }

  const withMatches = (products?.items || []).filter((p: any) => p.best_match);
  const without = (products?.items || []).filter((p: any) => !p.best_match);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-800">Product Matching</h1>
        <p className="text-sm text-slate-500">Nepal → China equivalence with evidence-based confidence</p>
      </div>
      <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs text-slate-500">
        Matching compares text, category, specifications (capacity/weight/material), variants, and image hashes when images are actually collected.
        Missing evidence lowers confidence — a product is never labelled an exact match without support. Classifications: strong ≥80%, possible ≥60%, weak ≥40%.
      </div>
      {msg && <p className="rounded-lg bg-brand-50 px-3 py-2 text-xs text-brand-700">{msg}</p>}
      {loading ? <Spinner /> : (products?.items || []).length === 0 ? (
        <div className="card"><EmptyState title="Nothing to match yet" hint="Import Nepal products and China supplier listings first." /></div>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[900px]">
            <thead className="bg-slate-50"><tr>
              <th className="th">Nepal product</th><th className="th">Best China candidate</th><th className="th">Supplier</th>
              <th className="th">Class</th><th className="th">Confidence</th><th className="th">Spec</th><th className="th">Image</th><th className="th">Rank</th><th className="th"></th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {[...withMatches, ...without].map((p: any) => {
                const m = p.best_match;
                return (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="td max-w-64">
                      <Link href={`/opportunities/${p.id}`} className="text-brand-700 hover:underline"><span className="line-clamp-2">{p.title}</span></Link>
                      <DemoTag isDemo={p.is_demo} />
                    </td>
                    <td className="td max-w-64 text-xs">{m ? <span className="line-clamp-2">{m.supplier_listing?.title}</span> : <span className="text-slate-400">No candidate</span>}</td>
                    <td className="td text-xs">{m?.supplier?.name || "—"}</td>
                    <td className="td">{m ? <Badge tone={m.classification}>{m.classification.replace("_", " ")}</Badge> : "—"}</td>
                    <td className="td text-xs font-semibold">{m ? `${(m.overall_confidence * 100).toFixed(0)}%` : "—"}</td>
                    <td className="td text-xs">{m?.spec_match_score != null ? `${(m.spec_match_score * 100).toFixed(0)}%` : "Unavailable"}</td>
                    <td className="td text-xs">{m?.image_match_score != null ? `${(m.image_match_score * 100).toFixed(0)}%` : "Unavailable"}</td>
                    <td className="td text-xs">{m?.supplier_rank ? `#${m.supplier_rank}` : "—"}</td>
                    <td className="td">
                      <button className="btn-ghost px-2 py-1 text-xs" disabled={busyId === p.id} onClick={() => rematch(p.id)}>
                        <RefreshCw className={`h-3 w-3 ${busyId === p.id ? "animate-spin" : ""}`} /> Re-match
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
