"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus, ExternalLink, Upload } from "lucide-react";
import { useFetch } from "@/lib/hooks";
import { post } from "@/lib/api";
import { Badge, DemoTag, EmptyState, Field, Modal, Spinner, Tabs } from "@/components/ui";
import CsvImport from "@/components/CsvImport";
import { dt, npr } from "@/lib/format";

export default function NepalPage() {
  const [q, setQ] = useState("");
  const [source, setSource] = useState("");
  const params = new URLSearchParams({ page_size: "100" });
  if (q) params.set("q", q);
  if (source) params.set("source_key", source);
  const { data, reload, loading } = useFetch<any>(`/api/listings?${params}`, 20000);
  const { data: sources } = useFetch<any>("/api/sources");
  const { data: cats } = useFetch<any>("/api/categories");
  const [tab, setTab] = useState("listings");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<any>({ title: "", price_npr: "", seller_name: "", url: "", category_id: "", rating: "", review_count: "", is_demo: false });
  const [msg, setMsg] = useState("");

  async function save() {
    setMsg("");
    try {
      await post("/api/listings", {
        title: form.title,
        url: form.url || undefined,
        price_npr: form.price_npr ? Number(form.price_npr) : undefined,
        seller_name: form.seller_name || undefined,
        category_id: form.category_id ? Number(form.category_id) : undefined,
        rating: form.rating ? Number(form.rating) : undefined,
        review_count: form.review_count ? Number(form.review_count) : undefined,
        is_demo: form.is_demo,
        source_name: "manual_entry",
      });
      setOpen(false);
      setForm({ title: "", price_npr: "", seller_name: "", url: "", category_id: "", rating: "", review_count: "", is_demo: false });
      reload();
    } catch (e: any) { setMsg(e.message); }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-800">Nepal Market Research</h1>
          <p className="text-sm text-slate-500">Observed marketplace listings with full provenance</p>
        </div>
        <button className="btn-primary" onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> Manual entry</button>
      </div>

      <Tabs active={tab} onChange={setTab} tabs={[{ id: "listings", label: `Listings (${data?.total ?? 0})` }, { id: "import", label: "CSV import" }]} />

      {tab === "import" && (
        <div className="card p-5">
          <CsvImport importType="marketplace" onImported={reload} title="Import Nepal marketplace observations" />
          <p className="mt-3 text-[11px] text-slate-400">
            Use exports you are authorized to collect, manual research sheets, or authorized data providers.
            Columns: title, url, price_npr, original_price_npr, seller_name, brand, category, rating, review_count, availability, search_keyword, search_position, spec_*.
            Duplicate URLs update existing listings and append price history — nothing is overwritten silently.
          </p>
        </div>
      )}

      {tab === "listings" && (
        <>
          <div className="card flex flex-wrap gap-2 p-3">
            <input className="input max-w-64" placeholder="Search titles…" value={q} onChange={(e) => setQ(e.target.value)} />
            <select className="input w-auto" value={source} onChange={(e) => setSource(e.target.value)}>
              <option value="">All sources</option>
              {(sources?.items || []).map((s: any) => <option key={s.key} value={s.key}>{s.name}</option>)}
              <option value="manual">Manual entry</option>
            </select>
          </div>
          {loading ? <Spinner /> : (data?.items || []).length === 0 ? (
            <div className="card"><EmptyState title="No listings collected yet" hint="Run a scan against permitted sources, import a CSV, or add observations manually. The platform never fabricates listings." action={<button className="btn-secondary mt-2" onClick={() => setTab("import")}><Upload className="h-4 w-4" /> Import CSV</button>} /></div>
          ) : (
            <div className="card overflow-x-auto">
              <table className="w-full min-w-[900px]">
                <thead className="bg-slate-50"><tr>
                  <th className="th">Title</th><th className="th">Price</th><th className="th">Seller</th><th className="th">Rating / reviews</th>
                  <th className="th">Keyword</th><th className="th">Source</th><th className="th">Collected</th><th className="th">Product</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map((l: any) => (
                    <tr key={l.id} className="hover:bg-slate-50">
                      <td className="td max-w-80">
                        {l.url ? <a className="text-brand-700 hover:underline" href={l.url} target="_blank" rel="noopener noreferrer"><span className="line-clamp-2">{l.title}</span> <ExternalLink className="inline h-3 w-3" /></a> : <span className="line-clamp-2">{l.title}</span>}
                        <DemoTag isDemo={l.is_demo} />
                      </td>
                      <td className="td whitespace-nowrap text-xs">
                        {npr(l.price_npr)}
                        {l.discount_pct ? <div className="text-emerald-600">-{l.discount_pct}%</div> : null}
                      </td>
                      <td className="td text-xs">{l.seller_name || "Unavailable"}</td>
                      <td className="td text-xs">{l.rating ?? "—"} / {l.review_count ?? "—"}</td>
                      <td className="td text-xs">{l.search_keyword || "—"}</td>
                      <td className="td text-xs"><Badge tone={l.verification_status}>{l.source_key}</Badge></td>
                      <td className="td text-xs">{dt(l.collected_at)}</td>
                      <td className="td text-xs">{l.product_id ? <Link className="text-brand-600 hover:underline" href={`/opportunities/${l.product_id}`}>#{l.product_id}</Link> : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Add Nepal listing manually">
        <div className="space-y-3">
          <Field label="Product title *"><input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Observed price (NPR)"><input className="input" type="number" value={form.price_npr} onChange={(e) => setForm({ ...form, price_npr: e.target.value })} /></Field>
            <Field label="Seller"><input className="input" value={form.seller_name} onChange={(e) => setForm({ ...form, seller_name: e.target.value })} /></Field>
          </div>
          <Field label="Listing URL"><input className="input" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://…" /></Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Category">
              <select className="input" value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
                <option value="">Auto-detect</option>
                {(cats?.items || []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Rating (0–5)"><input className="input" type="number" step="0.1" min="0" max="5" value={form.rating} onChange={(e) => setForm({ ...form, rating: e.target.value })} /></Field>
            <Field label="Review count"><input className="input" type="number" min="0" value={form.review_count} onChange={(e) => setForm({ ...form, review_count: e.target.value })} /></Field>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={form.is_demo} onChange={(e) => setForm({ ...form, is_demo: e.target.checked })} />
            This is synthetic/demo data (not a real observation)
          </label>
          {msg && <p className="text-xs text-rose-600">{msg}</p>}
          <button className="btn-primary w-full" onClick={save} disabled={!form.title}>Save listing</button>
        </div>
      </Modal>
    </div>
  );
}
