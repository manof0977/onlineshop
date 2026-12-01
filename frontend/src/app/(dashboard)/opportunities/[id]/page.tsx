"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ExternalLink, RefreshCw, Sparkles, ArrowLeft } from "lucide-react";
import { useFetch } from "@/lib/hooks";
import { post, put } from "@/lib/api";
import { Badge, BandBadge, DemoTag, ErrorBanner, ScoreBar, Sparkline, Spinner, Tabs, Field } from "@/components/ui";
import { dt, npr, num, pct } from "@/lib/format";

const FACTOR_LABELS: Record<string, string> = {
  nepal_demand: "Nepal demand signals", trends_growth: "Google Trends growth", competition: "Nepal competition",
  net_margin: "Estimated net margin", price_advantage: "China price advantage", size_weight: "Shipping size/weight",
  seasonality: "Seasonality & durability", confidence: "Supplier & data confidence",
};

export default function ProductDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { data: p, error, reload } = useFetch<any>(`/api/products/${id}`, 10000);
  const { data: listings } = useFetch<any>(`/api/products/${id}/listings`);
  const { data: matches, reload: reloadMatches } = useFetch<any>(`/api/products/${id}/matches`);
  const { data: history } = useFetch<any>(`/api/products/${id}/history`);
  const { data: opp, reload: reloadOpp } = useFetch<any>(`/api/products/${id}/opportunity`);
  const { data: calcs } = useFetch<any>(`/api/products/${id}/calculations`);
  const { data: trends } = useFetch<any>("/api/trends");
  const [tab, setTab] = useState("listings");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [hsCode, setHsCode] = useState<string | null>(null);
  const [aiNarrative, setAiNarrative] = useState<any>(null);

  if (error) return <ErrorBanner message={error} />;
  if (!p) return <Spinner />;

  const calc = calcs?.items?.[0];
  const scenarios = calc?.scenarios || {};
  const pricePoints = (history?.price_history || []).slice().reverse().map((h: any) => h.price_npr).filter((x: any) => x != null);
  const relatedTrends = (trends?.items || []).filter((t: any) =>
    t.keyword_text.toLowerCase().split(/\s+/).some((w: string) => w.length > 3 && p.normalized_title.includes(w)));

  async function rematch() {
    setBusy(true); setMsg("");
    try { await post(`/api/products/${id}/rematch`); await reloadMatches(); setMsg("Matching re-run against all supplier candidates."); }
    catch (e: any) { setMsg(e.message); } finally { setBusy(false); }
  }
  async function rescore() {
    setBusy(true); setMsg("");
    try {
      const { get } = await import("@/lib/api");
      await get(`/api/products/${id}/opportunity?recompute=true`);
      await reloadOpp();
      setMsg("Opportunity score recomputed from current evidence.");
    } catch (e: any) { setMsg(e.message); }
    finally { setBusy(false); }
  }
  async function saveHs() {
    if (!hsCode) return;
    await put(`/api/products/${id}`, { hs_code: hsCode });
    setMsg("HS code saved (marked unverified — confirm with Nepal Customs).");
    reload();
  }
  async function explainAi() {
    setBusy(true);
    try { setAiNarrative(await post(`/api/ai/explain/${id}`)); }
    catch (e: any) { setMsg(e.message); } finally { setBusy(false); }
  }
  async function reviewMatch(matchId: number, status: string) {
    await put(`/api/products/matches/${matchId}`, { status });
    reloadMatches();
  }

  return (
    <div className="space-y-5">
      <Link href="/opportunities" className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700"><ArrowLeft className="h-3 w-3" /> All opportunities</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-800">{p.title} <DemoTag isDemo={p.is_demo} /></h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            {p.brand && <span>Brand: {p.brand}</span>}
            {p.model && <span>Model: {p.model}</span>}
            <Badge tone={p.research_status === "deep_research" ? "running" : "pending"}>{p.research_status}</Badge>
            {p.needs_verification && <Badge tone="restricted">needs verification</Badge>}
            <span>Updated {dt(p.updated_at)}</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {p.opportunity && (
            <div className="text-right">
              <div className="text-2xl font-bold tabular-nums">{p.opportunity.score.toFixed(1)}</div>
              <BandBadge band={p.opportunity.band} />
            </div>
          )}
        </div>
      </div>

      {msg && <p className="rounded-lg bg-brand-50 px-3 py-2 text-xs text-brand-700">{msg}</p>}

      <div className="grid gap-4 md:grid-cols-4">
        <div className="card p-3"><div className="label">Nepal observed price</div><div className="text-lg font-semibold">{npr(p.nepal_price_min_npr)}{p.nepal_price_max_npr && p.nepal_price_max_npr !== p.nepal_price_min_npr ? ` – ${npr(p.nepal_price_max_npr)}` : ""}</div><div className="text-[11px] text-slate-400">{p.listing_count} competing listings</div></div>
        <div className="card p-3"><div className="label">Best China match</div><div className="text-lg font-semibold">{p.best_match ? `${(p.best_match.overall_confidence * 100).toFixed(0)}%` : "Unavailable"}</div><div className="text-[11px] text-slate-400">{p.best_match ? `${p.best_match.classification} match` : "No supplier candidate yet"}</div></div>
        <div className="card p-3"><div className="label">Landed cost / unit</div><div className="text-lg font-semibold">{calc ? npr(calc.outputs?.per_unit_landed_cost_npr) : "Unavailable"}</div><div className="text-[11px] text-slate-400">{calc ? `basis: ${calc.inputs?.price_basis}` : "Run scan or calculator"}</div></div>
        <div className="card p-3"><div className="label">Net margin (normal)</div><div className="text-lg font-semibold">{pct(calc?.outputs?.net_profit_margin_pct)}</div><div className="text-[11px] text-slate-400">estimate, not a guarantee</div></div>
      </div>

      <Tabs active={tab} onChange={setTab} tabs={[
        { id: "listings", label: `Nepal listings (${listings?.items?.length ?? 0})` },
        { id: "matches", label: `China matches (${matches?.items?.length ?? 0})` },
        { id: "costs", label: "Landed cost & scenarios" },
        { id: "score", label: "Score explanation" },
        { id: "history", label: "History" },
        { id: "trends", label: "Search trends" },
      ]} />

      {tab === "listings" && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[800px]">
            <thead className="bg-slate-50"><tr>
              <th className="th">Listing</th><th className="th">Seller</th><th className="th">Price</th><th className="th">Rating</th>
              <th className="th">Reviews</th><th className="th">Availability</th><th className="th">Source</th><th className="th">Collected</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {(listings?.items || []).map((l: any) => (
                <tr key={l.id}>
                  <td className="td max-w-80">
                    {l.url ? <a href={l.url} target="_blank" rel="noopener noreferrer" className="text-brand-700 hover:underline">{l.title} <ExternalLink className="inline h-3 w-3" /></a> : l.title}
                    <div className="mt-0.5"><DemoTag isDemo={l.is_demo} /></div>
                  </td>
                  <td className="td text-xs">{l.seller_name || "Unavailable"}</td>
                  <td className="td text-xs">{npr(l.price_npr)}{l.original_price_npr && <div className="text-slate-400 line-through">{npr(l.original_price_npr)}</div>}</td>
                  <td className="td text-xs">{l.rating ?? "Unavailable"}</td>
                  <td className="td text-xs">{l.review_count ?? "Unavailable"}</td>
                  <td className="td text-xs">{l.availability || "Unavailable"}</td>
                  <td className="td text-xs"><Badge tone={l.verification_status}>{l.data_kind}</Badge> {l.source_key}</td>
                  <td className="td text-xs">{dt(l.collected_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-400">Review counts are popularity signals — not units sold. Verified sales are only shown when an authorized source provides them.</p>
        </div>
      )}

      {tab === "matches" && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-500">Ranked supplier candidates. Listing prices are indicative unless a verified quote exists.</p>
            <button className="btn-secondary" onClick={rematch} disabled={busy}><RefreshCw className="h-3.5 w-3.5" /> Re-run matching</button>
          </div>
          {(matches?.items || []).length === 0 && <div className="card p-6 text-center text-sm text-slate-400">No China matches yet. Add supplier listings (China Suppliers page) or run a scan.</div>}
          {(matches?.items || []).map((m: any) => (
            <div key={m.id} className="card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    {m.supplier_rank && <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-600 text-xs font-bold text-white">#{m.supplier_rank}</span>}
                    <span className="text-sm font-semibold text-slate-700">{m.supplier_listing?.title}</span>
                    <DemoTag isDemo={m.supplier_listing?.is_demo} />
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {m.supplier?.name} · {m.supplier?.location || "location unavailable"} ·{" "}
                    {m.supplier_listing?.url && <a className="text-brand-600 hover:underline" href={m.supplier_listing.url} target="_blank" rel="noopener noreferrer">source <ExternalLink className="inline h-3 w-3" /></a>}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2 text-xs">
                    <Badge tone={m.classification}>{m.classification.replace("_", " ")}</Badge>
                    <Badge tone={m.supplier?.verification_status || "unverified"}>supplier: {m.supplier?.verification_status || "unverified"}</Badge>
                    <Badge tone="indicative">price: {m.supplier_listing?.data_kind}</Badge>
                    {m.status !== "auto" && <Badge tone={m.status === "manual_confirmed" ? "verified" : "failed"}>{m.status.replace("_", " ")}</Badge>}
                  </div>
                </div>
                <div className="text-right text-xs">
                  <div className="text-lg font-bold">{m.supplier_listing?.indicative_price != null ? `${m.supplier_listing.currency} ${num(m.supplier_listing.indicative_price)}` : "Unavailable"}</div>
                  <div className="text-slate-400">MOQ {m.supplier_listing?.moq ?? "Unavailable"}</div>
                  <div className="mt-1">Overall <b>{(m.overall_confidence * 100).toFixed(0)}%</b></div>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-500 sm:grid-cols-4">
                <div>Text similarity: <b>{(m.similarity_score * 100).toFixed(0)}%</b></div>
                <div>Spec match: <b>{m.spec_match_score != null ? `${(m.spec_match_score * 100).toFixed(0)}%` : "Unavailable"}</b></div>
                <div>Image match: <b>{m.image_match_score != null ? `${(m.image_match_score * 100).toFixed(0)}%` : "Unavailable"}</b></div>
                <div>Variant match: <b>{m.variant_match_score != null ? `${(m.variant_match_score * 100).toFixed(0)}%` : "Unavailable"}</b></div>
              </div>
              {(m.differences?.length > 0 || m.missing_specs?.length > 0) && (
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {m.differences?.length > 0 && <div className="rounded-lg bg-amber-50 px-3 py-2 text-[11px] text-amber-800"><b>Differences:</b> {m.differences.join("; ")}</div>}
                  {m.missing_specs?.length > 0 && <div className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-500"><b>Missing evidence:</b> {m.missing_specs.join("; ")}</div>}
                </div>
              )}
              {m.rank_explanation?.notes && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-[11px] font-medium text-brand-600">Supplier ranking explanation</summary>
                  <div className="mt-1 grid gap-1 sm:grid-cols-2">
                    {Object.entries(m.rank_explanation.notes).map(([k, v]: any) => (
                      <div key={k} className="text-[11px] text-slate-500"><b className="capitalize">{k.replace(/_/g, " ")}:</b> {v}</div>
                    ))}
                  </div>
                </details>
              )}
              <div className="mt-3 flex gap-2">
                <button className="btn-secondary px-2 py-1 text-xs" onClick={() => reviewMatch(m.id, "manual_confirmed")}>Confirm match</button>
                <button className="btn-ghost px-2 py-1 text-xs text-rose-600" onClick={() => reviewMatch(m.id, "manual_rejected")}>Reject</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "costs" && (
        <div className="space-y-4">
          {!calc ? (
            <div className="card p-6 text-center text-sm text-slate-400">
              No landed-cost calculation yet. Requires a China match plus sourced FX/customs/shipping rates — or use the <Link href="/calculator" className="text-brand-600 underline">Profit Calculator</Link>.
            </div>
          ) : (
            <>
              <div className="card overflow-x-auto">
                <div className="border-b border-slate-100 px-4 py-3 text-sm font-semibold text-slate-700">Scenario comparison — {calc.label}</div>
                <table className="w-full min-w-[600px]">
                  <thead className="bg-slate-50"><tr><th className="th">Metric</th><th className="th">Conservative</th><th className="th">Normal</th><th className="th">Optimistic</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {[
                      ["per_unit_landed_cost_npr", "Landed cost / unit", npr],
                      ["selling_price_npr", "Selling price", npr],
                      ["net_contribution_per_unit_npr", "Net contribution / unit", npr],
                      ["total_expected_net_profit_npr", "Total expected net profit", npr],
                      ["net_profit_margin_pct", "Net margin", pct],
                      ["break_even_selling_price_npr", "Break-even price", npr],
                    ].map(([key, label, fmt]: any) => (
                      <tr key={key}>
                        <td className="td text-xs font-medium">{label}</td>
                        {["conservative", "normal", "optimistic"].map((s) => (
                          <td key={s} className="td text-xs tabular-nums">{fmt(scenarios[s]?.[key])}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="card p-4">
                <div className="text-sm font-semibold text-slate-700">Normal scenario breakdown</div>
                <div className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-xs text-slate-600 sm:grid-cols-3">
                  {Object.entries(calc.outputs || {}).filter(([k, v]) => k.endsWith("_npr") && typeof v === "number").map(([k, v]: any) => (
                    <div key={k} className="flex justify-between border-b border-slate-50 py-1">
                      <span className="capitalize text-slate-400">{k.replace(/_npr$/, "").replace(/_/g, " ")}</span>
                      <span className="tabular-nums">{npr(v)}</span>
                    </div>
                  ))}
                </div>
                {(calc.outputs?.warnings || []).length > 0 && (
                  <div className="mt-3 space-y-1">
                    {calc.outputs.warnings.map((w: string, i: number) => (
                      <p key={i} className="rounded bg-amber-50 px-2 py-1 text-[11px] text-amber-800">⚠ {w}</p>
                    ))}
                  </div>
                )}
                <p className="mt-2 text-[11px] text-slate-400">Calculation v{calc.version} · inputs stored for audit · {dt(calc.created_at)}</p>
              </div>
            </>
          )}
          <div className="card p-4">
            <div className="text-sm font-semibold text-slate-700">HS classification</div>
            <p className="mt-1 text-xs text-slate-500">Current: <b>{p.attributes?.hs_code || "none"}</b> {p.attributes?.hs_code && !p.attributes?.hs_code_verified && <Badge tone="restricted">unverified</Badge>}</p>
            <div className="mt-2 flex gap-2">
              <input className="input max-w-48" placeholder="e.g. 8516.60" value={hsCode ?? p.attributes?.hs_code ?? ""} onChange={(e) => setHsCode(e.target.value)} />
              <button className="btn-secondary" onClick={saveHs}>Save HS code</button>
            </div>
            <p className="mt-1 text-[11px] text-slate-400">AI may suggest codes, but classification must be verified against the Nepal Customs tariff schedule.</p>
          </div>
        </div>
      )}

      {tab === "score" && (
        <div className="space-y-4">
          {!opp?.available ? (
            <div className="card p-6 text-center text-sm text-slate-400">Not scored yet — run a scan.</div>
          ) : (
            <div className="card p-4">
              <div className="flex items-center justify-between">
                <div className="text-sm font-semibold text-slate-700">Why this score? ({opp.score.toFixed(1)} / 100)</div>
                <div className="flex gap-2">
                  <button className="btn-secondary text-xs" onClick={rescore} disabled={busy}><RefreshCw className="h-3 w-3" /> Recompute</button>
                  <button className="btn-secondary text-xs" onClick={explainAi} disabled={busy}><Sparkles className="h-3 w-3" /> AI explanation</button>
                </div>
              </div>
              <div className="mt-3 space-y-3">
                {Object.entries(opp.factors || {}).map(([key, f]: any) => (
                  <div key={key} className="flex flex-col gap-1 border-b border-slate-50 pb-2 sm:flex-row sm:items-center sm:gap-4">
                    <div className="w-56 shrink-0 text-xs font-medium text-slate-600">{FACTOR_LABELS[key] || key}</div>
                    <ScoreBar score={f.available ? f.score : null} weight={f.weight} />
                    <div className="flex-1 text-[11px] text-slate-500">{opp.explanations?.[key]}</div>
                  </div>
                ))}
              </div>
              {opp.missing_inputs?.length > 0 && (
                <p className="mt-3 rounded-lg bg-orange-50 px-3 py-2 text-[11px] text-orange-700">
                  Missing inputs contribute zero and reduce confidence: {opp.missing_inputs.map((m: string) => FACTOR_LABELS[m] || m).join(", ")}.
                </p>
              )}
              <p className="mt-2 text-[11px] text-slate-400">Data confidence: {(opp.data_confidence * 100).toFixed(0)}% · scored {dt(opp.created_at)} · opportunity score ≠ guaranteed profit.</p>
              {aiNarrative && (
                <div className="mt-3 rounded-lg border border-brand-100 bg-brand-50 p-3 text-xs text-slate-700">
                  {aiNarrative.available ? (
                    <>
                      <p>{aiNarrative.summary}</p>
                      {aiNarrative.risks?.length > 0 && <p className="mt-1"><b>Risks:</b> {aiNarrative.risks.join("; ")}</p>}
                      {aiNarrative.next_steps?.length > 0 && <p className="mt-1"><b>Next steps:</b> {aiNarrative.next_steps.join("; ")}</p>}
                    </>
                  ) : <p>AI unavailable — deterministic explanations above are authoritative. Configure OPENAI_API_KEY for narrative summaries.</p>}
                </div>
              )}
            </div>
          )}
          {(opp?.demand_signals || []).length > 0 && (
            <div className="card p-4">
              <div className="text-sm font-semibold text-slate-700">Demand signals</div>
              <div className="mt-2 space-y-2">
                {opp.demand_signals.map((d: any, i: number) => (
                  <div key={i} className="flex items-start gap-2 text-xs">
                    <Badge tone={d.data_kind}>{d.kind.replace(/_/g, " ")}</Badge>
                    <div className="text-slate-500">{d.value != null && <b>{d.value} </b>}{JSON.stringify(d.basis)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === "history" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="card p-4">
            <div className="text-sm font-semibold text-slate-700">Price observations</div>
            <div className="mt-2"><Sparkline points={pricePoints} width={320} height={60} /></div>
            <div className="mt-2 max-h-72 overflow-y-auto">
              <table className="w-full">
                <thead className="bg-slate-50"><tr><th className="th">Price</th><th className="th">Availability</th><th className="th">Position</th><th className="th">Observed</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {(history?.price_history || []).map((h: any) => (
                    <tr key={h.id}>
                      <td className="td text-xs">{npr(h.price_npr)}</td>
                      <td className="td text-xs">{h.availability || "—"}</td>
                      <td className="td text-xs">{h.search_position ?? "—"}</td>
                      <td className="td text-xs">{dt(h.observed_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="card p-4">
            <div className="text-sm font-semibold text-slate-700">Review & rating history</div>
            <div className="mt-2 max-h-80 overflow-y-auto">
              <table className="w-full">
                <thead className="bg-slate-50"><tr><th className="th">Rating</th><th className="th">Reviews</th><th className="th">Observed</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {(history?.review_history || []).map((h: any) => (
                    <tr key={h.id}>
                      <td className="td text-xs">{h.rating ?? "—"}</td>
                      <td className="td text-xs">{h.review_count ?? "—"}</td>
                      <td className="td text-xs">{dt(h.observed_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {(history?.review_history || []).length === 0 && <p className="py-6 text-center text-xs text-slate-400">No review observations yet.</p>}
            </div>
            <p className="mt-2 text-[11px] text-slate-400">Review growth is a popularity signal, never a claim of units sold.</p>
          </div>
        </div>
      )}

      {tab === "trends" && (
        <div className="card p-4">
          <div className="text-sm font-semibold text-slate-700">Related search interest</div>
          {relatedTrends.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-400">No trend observations match this product's keywords. Import Google Trends CSV exports on the Trends page.</p>
          ) : (
            <table className="mt-2 w-full">
              <thead className="bg-slate-50"><tr><th className="th">Keyword</th><th className="th">Interest (0–100)</th><th className="th">Direction</th><th className="th">Seasonal</th><th className="th">Source</th><th className="th">Observed</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {relatedTrends.map((t: any) => (
                  <tr key={t.id}>
                    <td className="td text-xs">{t.keyword_text}</td>
                    <td className="td text-xs">{num(t.interest, 0)}</td>
                    <td className="td"><Badge tone={t.direction === "rising" ? "ok" : t.direction === "declining" ? "failed" : "pending"}>{t.direction}</Badge></td>
                    <td className="td text-xs">{t.is_seasonal ? "yes" : "no"}</td>
                    <td className="td text-xs">{t.source_name} {t.is_unofficial && <Badge tone="restricted">unofficial</Badge>}</td>
                    <td className="td text-xs">{dt(t.observed_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="mt-2 text-[11px] text-slate-400">Trends values are relative interest scores — not absolute search volumes or sales quantities.</p>
        </div>
      )}
    </div>
  );
}
