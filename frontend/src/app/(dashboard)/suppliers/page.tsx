"use client";

import { useState } from "react";
import { Plus, ExternalLink, BadgeCheck } from "lucide-react";
import { useFetch } from "@/lib/hooks";
import { post } from "@/lib/api";
import { Badge, DemoTag, EmptyState, Field, Modal, Spinner, Tabs } from "@/components/ui";
import CsvImport from "@/components/CsvImport";
import { dt, num } from "@/lib/format";

export default function SuppliersPage() {
  const { data: listings, reload, loading } = useFetch<any>("/api/suppliers/listings?page_size=100", 20000);
  const { data: suppliers } = useFetch<any>("/api/suppliers");
  const { data: quotes, reload: reloadQuotes } = useFetch<any>("/api/suppliers/quotes");
  const { data: products } = useFetch<any>("/api/products?page_size=100");
  const [tab, setTab] = useState("listings");
  const [open, setOpen] = useState(false);
  const [quoteOpen, setQuoteOpen] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const [form, setForm] = useState<any>({ supplier_name: "", title: "", url: "", indicative_price: "", currency: "CNY", moq: "", weight_kg: "", material: "", dimensions: "", location: "", is_demo: false });
  const [qform, setQform] = useState<any>({ unit_price: "", currency: "CNY", moq: "", quantity: "", quote_reference: "", verification_status: "verified", product_id: "", notes: "" });

  async function saveListing() {
    setMsg("");
    try {
      await post("/api/suppliers/listings", {
        supplier_name: form.supplier_name, title: form.title, url: form.url || undefined,
        indicative_price: form.indicative_price ? Number(form.indicative_price) : undefined,
        currency: form.currency, moq: form.moq ? Number(form.moq) : undefined,
        weight_kg: form.weight_kg ? Number(form.weight_kg) : undefined,
        material: form.material || undefined, dimensions: form.dimensions || undefined,
        location: form.location || undefined, is_demo: form.is_demo,
      });
      setOpen(false);
      setForm({ supplier_name: "", title: "", url: "", indicative_price: "", currency: "CNY", moq: "", weight_kg: "", material: "", dimensions: "", location: "", is_demo: false });
      reload();
    } catch (e: any) { setMsg(e.message); }
  }

  async function saveQuote() {
    setMsg("");
    try {
      await post("/api/suppliers/quotes", {
        supplier_id: quoteOpen.supplier_id, supplier_listing_id: quoteOpen.id,
        product_id: qform.product_id ? Number(qform.product_id) : undefined,
        unit_price: Number(qform.unit_price), currency: qform.currency,
        moq: qform.moq ? Number(qform.moq) : undefined,
        quantity: qform.quantity ? Number(qform.quantity) : undefined,
        quote_reference: qform.quote_reference || undefined,
        verification_status: qform.verification_status, notes: qform.notes,
      });
      setQuoteOpen(null);
      setQform({ unit_price: "", currency: "CNY", moq: "", quantity: "", quote_reference: "", verification_status: "verified", product_id: "", notes: "" });
      reloadQuotes();
      setTab("quotes");
    } catch (e: any) { setMsg(e.message); }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-800">China Suppliers</h1>
          <p className="text-sm text-slate-500">Supplier candidates, indicative listings, and verified quotations</p>
        </div>
        <button className="btn-primary" onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> Add supplier listing</button>
      </div>

      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
        <b>Honesty rules:</b> public listing prices are <b>indicative</b>, never confirmed quotes. 1688/Alibaba often require login or present anti-bot walls — the connectors mark them restricted and never bypass.
        Paste a supplier URL and record a <b>verified quotation</b> (WeChat/email reference) for reliable numbers. No orders or payments are ever placed automatically.
      </div>

      <Tabs active={tab} onChange={setTab} tabs={[
        { id: "listings", label: `Supplier listings (${listings?.total ?? 0})` },
        { id: "suppliers", label: `Suppliers (${suppliers?.total ?? 0})` },
        { id: "quotes", label: `Quotations (${quotes?.items?.length ?? 0})` },
        { id: "import", label: "CSV import" },
      ]} />

      {tab === "import" && (
        <div className="card p-5">
          <CsvImport importType="suppliers" onImported={reload} title="Import supplier listings (supplier-provided files, agent sheets)" />
        </div>
      )}

      {tab === "listings" && (loading ? <Spinner /> : (listings?.items || []).length === 0 ? (
        <div className="card"><EmptyState title="No supplier listings yet" hint="Paste supplier URLs manually, import supplier CSV files, or run a scan against permitted China sources." /></div>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[900px]">
            <thead className="bg-slate-50"><tr>
              <th className="th">Product</th><th className="th">Supplier</th><th className="th">Indicative price</th><th className="th">MOQ</th>
              <th className="th">Weight</th><th className="th">Material</th><th className="th">Status</th><th className="th">Collected</th><th className="th"></th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {listings.items.map((l: any) => (
                <tr key={l.id} className="hover:bg-slate-50">
                  <td className="td max-w-72">
                    {l.url ? <a className="text-brand-700 hover:underline" href={l.url} target="_blank" rel="noopener noreferrer"><span className="line-clamp-2">{l.title}</span> <ExternalLink className="inline h-3 w-3" /></a> : <span className="line-clamp-2">{l.title}</span>}
                    <DemoTag isDemo={l.is_demo} />
                  </td>
                  <td className="td text-xs">{l.supplier?.name}<div className="text-slate-400">{l.supplier?.location || ""}</div></td>
                  <td className="td text-xs">{l.indicative_price != null ? `${l.currency} ${num(l.indicative_price)}` : "Unavailable"}</td>
                  <td className="td text-xs">{l.moq ?? "Unavailable"}</td>
                  <td className="td text-xs">{l.weight_kg != null ? `${l.weight_kg} kg` : "Unavailable"}</td>
                  <td className="td text-xs">{l.material || "Unavailable"}</td>
                  <td className="td"><Badge tone={l.verification_status}>{l.data_kind}</Badge></td>
                  <td className="td text-xs">{dt(l.collected_at)}</td>
                  <td className="td"><button className="btn-secondary px-2 py-1 text-xs" onClick={() => setQuoteOpen(l)}><BadgeCheck className="h-3 w-3" /> Quote</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      {tab === "suppliers" && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[700px]">
            <thead className="bg-slate-50"><tr>
              <th className="th">Supplier</th><th className="th">Location</th><th className="th">Verification</th>
              <th className="th">Lead time</th><th className="th">Listings</th><th className="th">Source</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {(suppliers?.items || []).map((s: any) => (
                <tr key={s.id}>
                  <td className="td text-sm font-medium">{s.name} <DemoTag isDemo={s.is_demo} /></td>
                  <td className="td text-xs">{s.location || "Unavailable"}</td>
                  <td className="td"><Badge tone={s.verification_status}>{s.verification_status}</Badge>
                    {Object.keys(s.verification_evidence || {}).length === 0 && <div className="text-[10px] text-slate-400">no evidence — treat as unverified</div>}
                  </td>
                  <td className="td text-xs">{s.lead_time_days != null ? `${s.lead_time_days} days` : "Unavailable"}</td>
                  <td className="td text-xs">{s.listing_count}</td>
                  <td className="td text-xs">{s.source_key}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {(suppliers?.items || []).length === 0 && <p className="py-8 text-center text-sm text-slate-400">No suppliers yet.</p>}
        </div>
      )}

      {tab === "quotes" && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[800px]">
            <thead className="bg-slate-50"><tr>
              <th className="th">Unit price</th><th className="th">Qty / MOQ</th><th className="th">Verification</th>
              <th className="th">Reference</th><th className="th">Product</th><th className="th">Notes</th><th className="th">Created</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {(quotes?.items || []).map((q: any) => (
                <tr key={q.id}>
                  <td className="td text-sm font-semibold">{q.currency} {num(q.unit_price)}</td>
                  <td className="td text-xs">{q.quantity ?? "—"} / {q.moq ?? "—"}</td>
                  <td className="td"><Badge tone={q.verification_status}>{q.verification_status}</Badge></td>
                  <td className="td text-xs">{q.quote_reference || "—"}</td>
                  <td className="td text-xs">{q.product_id ? `#${q.product_id}` : "—"}</td>
                  <td className="td max-w-56 truncate text-xs">{q.notes}</td>
                  <td className="td text-xs">{dt(q.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {(quotes?.items || []).length === 0 && <p className="py-8 text-center text-sm text-slate-400">No quotations recorded. Add one from a supplier listing.</p>}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Add supplier listing (manual / paste URL)" wide>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Supplier name *"><input className="input" value={form.supplier_name} onChange={(e) => setForm({ ...form, supplier_name: e.target.value })} /></Field>
          <Field label="Supplier location"><input className="input" placeholder="e.g. Yiwu, Zhejiang" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></Field>
          <div className="sm:col-span-2"><Field label="Product title *"><input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field></div>
          <div className="sm:col-span-2"><Field label="Supplier product URL" hint="1688 / Alibaba / other — stored as reference; no automated login or bypass"><input className="input" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://detail.1688.com/…" /></Field></div>
          <Field label="Indicative unit price"><input className="input" type="number" step="0.01" value={form.indicative_price} onChange={(e) => setForm({ ...form, indicative_price: e.target.value })} /></Field>
          <Field label="Currency">
            <select className="input" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
              <option>CNY</option><option>USD</option><option>NPR</option>
            </select>
          </Field>
          <Field label="MOQ"><input className="input" type="number" value={form.moq} onChange={(e) => setForm({ ...form, moq: e.target.value })} /></Field>
          <Field label="Unit weight (kg)"><input className="input" type="number" step="0.01" value={form.weight_kg} onChange={(e) => setForm({ ...form, weight_kg: e.target.value })} /></Field>
          <Field label="Material"><input className="input" value={form.material} onChange={(e) => setForm({ ...form, material: e.target.value })} /></Field>
          <Field label="Dimensions"><input className="input" placeholder="e.g. 25x15x10 cm" value={form.dimensions} onChange={(e) => setForm({ ...form, dimensions: e.target.value })} /></Field>
        </div>
        <label className="mt-3 flex items-center gap-2 text-xs text-slate-600">
          <input type="checkbox" checked={form.is_demo} onChange={(e) => setForm({ ...form, is_demo: e.target.checked })} /> Synthetic/demo data
        </label>
        {msg && <p className="mt-2 text-xs text-rose-600">{msg}</p>}
        <button className="btn-primary mt-3 w-full" onClick={saveListing} disabled={!form.supplier_name || !form.title}>Save supplier listing</button>
      </Modal>

      <Modal open={!!quoteOpen} onClose={() => setQuoteOpen(null)} title={`Record quotation — ${quoteOpen?.supplier?.name || ""}`}>
        <div className="space-y-3">
          <p className="text-xs text-slate-500">Listing: {quoteOpen?.title}</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Quoted unit price *"><input className="input" type="number" step="0.01" value={qform.unit_price} onChange={(e) => setQform({ ...qform, unit_price: e.target.value })} /></Field>
            <Field label="Currency">
              <select className="input" value={qform.currency} onChange={(e) => setQform({ ...qform, currency: e.target.value })}><option>CNY</option><option>USD</option><option>NPR</option></select>
            </Field>
            <Field label="Quoted quantity"><input className="input" type="number" value={qform.quantity} onChange={(e) => setQform({ ...qform, quantity: e.target.value })} /></Field>
            <Field label="MOQ"><input className="input" type="number" value={qform.moq} onChange={(e) => setQform({ ...qform, moq: e.target.value })} /></Field>
          </div>
          <Field label="Verification status">
            <select className="input" value={qform.verification_status} onChange={(e) => setQform({ ...qform, verification_status: e.target.value })}>
              <option value="verified">Verified (documented supplier quote)</option>
              <option value="negotiated">Negotiated</option>
              <option value="unverified">Unverified</option>
            </select>
          </Field>
          <Field label="Quote reference" hint="WeChat/email/file reference proving the quotation"><input className="input" value={qform.quote_reference} onChange={(e) => setQform({ ...qform, quote_reference: e.target.value })} /></Field>
          <Field label="Link to Nepal product (optional)">
            <select className="input" value={qform.product_id} onChange={(e) => setQform({ ...qform, product_id: e.target.value })}>
              <option value="">None</option>
              {(products?.items || []).map((p: any) => <option key={p.id} value={p.id}>#{p.id} {p.title.slice(0, 60)}</option>)}
            </select>
          </Field>
          <Field label="Notes"><textarea className="input" rows={2} value={qform.notes} onChange={(e) => setQform({ ...qform, notes: e.target.value })} /></Field>
          {msg && <p className="text-xs text-rose-600">{msg}</p>}
          <button className="btn-primary w-full" onClick={saveQuote} disabled={!qform.unit_price}>Save quotation</button>
        </div>
      </Modal>
    </div>
  );
}
