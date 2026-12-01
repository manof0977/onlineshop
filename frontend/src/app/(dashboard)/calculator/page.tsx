"use client";

import { useEffect, useState } from "react";
import { Calculator, Save, Wand2 } from "lucide-react";
import { get, post } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import { Badge, ErrorBanner, Field, Tabs } from "@/components/ui";
import { npr, pct } from "@/lib/format";

const DEFAULTS: any = {
  unit_price: "", quantity: 100, currency: "CNY", fx_rate_to_npr: "",
  china_domestic_transport_npr: 0, international_freight_npr: "", freight_rate_per_kg_npr: "",
  chargeable_weight_kg: "", freight_min_charge_npr: 0, insurance_pct: 0, insurance_flat_npr: 0,
  hs_code: "", duty_pct: 0, vat_pct: 0, excise_pct: 0, other_levies_pct: 0, other_levies_flat_npr: 0,
  clearance_fee_npr: 0, nepal_local_transport_npr: 0, packaging_per_unit_npr: 0, other_costs_npr: 0,
  selling_price_npr: "", marketplace_commission_pct: 0, payment_fee_pct: 0,
  marketing_cost_per_unit_npr: 0, delivery_cost_per_unit_npr: 0, return_allowance_pct: 0,
  fixed_overhead_npr: 0, price_basis: "indicative",
};

export default function CalculatorPage() {
  const [form, setForm] = useState<any>(DEFAULTS);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [savedId, setSavedId] = useState<number | null>(null);
  const [scenario, setScenario] = useState("normal");
  const [refNote, setRefNote] = useState<any>(null);
  const { data: products } = useFetch<any>("/api/products?page_size=100");
  const [productId, setProductId] = useState("");
  const [label, setLabel] = useState("");

  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));
  const numOrUndef = (v: any) => (v === "" || v === null ? undefined : Number(v));

  async function loadDefaults() {
    setError("");
    try {
      const d = await get<any>(`/api/calculations/defaults?currency=${form.currency}${form.hs_code ? `&hs_code=${encodeURIComponent(form.hs_code)}` : ""}`);
      setRefNote(d);
      const next = { ...form };
      if (d.fx) next.fx_rate_to_npr = d.fx.rate;
      if (d.customs) {
        next.duty_pct = d.customs.duty_pct; next.vat_pct = d.customs.vat_pct;
        next.excise_pct = d.customs.excise_pct; next.other_levies_pct = d.customs.other_levies_pct;
        next.other_levies_flat_npr = d.customs.other_levies_flat_npr;
      }
      if (d.shipping && d.fx) {
        // shipping rate is per kg in its own currency; convert with its FX if same base
        next.freight_rate_per_kg_npr = d.shipping.rate_per_kg * (d.shipping.currency === form.currency ? d.fx.rate : 1);
        if (d.shipping.currency !== form.currency) {
          setRefNote((r: any) => ({ ...r, shipWarning: `Shipping rate is in ${d.shipping.currency}; convert manually or add an FX rate for it.` }));
          next.freight_rate_per_kg_npr = "";
        }
        if (d.shipping.min_charge) next.freight_min_charge_npr = d.shipping.min_charge;
      }
      setForm(next);
    } catch (e: any) { setError(e.message); }
  }

  function buildPayload() {
    const payload: any = {
      unit_price: Number(form.unit_price), quantity: Number(form.quantity),
      currency: form.currency, fx_rate_to_npr: Number(form.fx_rate_to_npr),
      price_basis: form.price_basis, hs_code: form.hs_code || null,
      customs_verified: false,
    };
    for (const k of Object.keys(DEFAULTS)) {
      if (["unit_price", "quantity", "currency", "fx_rate_to_npr", "price_basis", "hs_code"].includes(k)) continue;
      const v = numOrUndef(form[k]);
      if (v !== undefined) payload[k] = v;
    }
    if (payload.international_freight_npr !== undefined) {
      delete payload.freight_rate_per_kg_npr; delete payload.chargeable_weight_kg;
    }
    return payload;
  }

  async function calculate(save: boolean) {
    setBusy(true); setError(""); setSavedId(null);
    try {
      const payload = buildPayload();
      if (save) {
        payload.label = label || "Manual calculation";
        if (productId) payload.product_id = Number(productId);
      } else {
        payload.label = label || "What-if (unsaved)";
      }
      // Both paths persist for auditability; the API always stores inputs+outputs.
      const res = await post<any>("/api/calculations/landed-cost", payload);
      setResult(res);
      setSavedId(res.id);
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }

  const out = result?.scenarios?.[scenario];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-800">Profit Calculator</h1>
        <p className="text-sm text-slate-500">Deterministic landed cost & net profit — Decimal math, versioned, auditable. AI never computes these totals.</p>
      </div>

      {error && <ErrorBanner message={error} />}

      <div className="grid gap-5 xl:grid-cols-2">
        <div className="space-y-4">
          <div className="card space-y-3 p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-700">1 · Purchase</h2>
              <button className="btn-ghost text-xs" onClick={loadDefaults}><Wand2 className="h-3 w-3" /> Prefill from stored rates</button>
            </div>
            {refNote && (
              <div className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
                FX: {refNote.fx ? `${refNote.fx.rate} (${refNote.fx.source_name}, ${refNote.fx.rate_date}${refNote.fx.stale ? ", STALE" : ""})` : "Unavailable — add a sourced rate in Settings"} ·
                Customs: {refNote.customs ? `${refNote.customs.hs_code} duty ${refNote.customs.duty_pct}% VAT ${refNote.customs.vat_pct}%` : "Unavailable for this HS code"} ·
                Shipping: {refNote.shipping ? `${refNote.shipping.rate_per_kg} ${refNote.shipping.currency}/kg (${refNote.shipping.mode})` : "Unavailable"}
                {refNote.shipWarning && <div className="text-amber-600">{refNote.shipWarning}</div>}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Field label="Unit price *"><input className="input" type="number" step="0.01" value={form.unit_price} onChange={(e) => set("unit_price", e.target.value)} /></Field>
              <Field label="Quantity *"><input className="input" type="number" value={form.quantity} onChange={(e) => set("quantity", e.target.value)} /></Field>
              <Field label="Currency"><select className="input" value={form.currency} onChange={(e) => set("currency", e.target.value)}><option>CNY</option><option>USD</option><option>NPR</option></select></Field>
              <Field label="FX → NPR *"><input className="input" type="number" step="0.0001" value={form.fx_rate_to_npr} onChange={(e) => set("fx_rate_to_npr", e.target.value)} /></Field>
            </div>
            <Field label="Price basis">
              <select className="input" value={form.price_basis} onChange={(e) => set("price_basis", e.target.value)}>
                <option value="indicative">Indicative listing price</option>
                <option value="verified">Verified quotation</option>
                <option value="negotiated">Negotiated quotation</option>
              </select>
            </Field>
          </div>

          <div className="card space-y-3 p-4">
            <h2 className="text-sm font-semibold text-slate-700">2 · Logistics (NPR)</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Field label="China domestic transport"><input className="input" type="number" value={form.china_domestic_transport_npr} onChange={(e) => set("china_domestic_transport_npr", e.target.value)} /></Field>
              <Field label="Intl freight total" hint="Overrides per-kg mode"><input className="input" type="number" value={form.international_freight_npr} onChange={(e) => set("international_freight_npr", e.target.value)} /></Field>
              <Field label="Freight rate / kg"><input className="input" type="number" value={form.freight_rate_per_kg_npr} onChange={(e) => set("freight_rate_per_kg_npr", e.target.value)} /></Field>
              <Field label="Chargeable weight (kg)"><input className="input" type="number" step="0.1" value={form.chargeable_weight_kg} onChange={(e) => set("chargeable_weight_kg", e.target.value)} /></Field>
              <Field label="Freight min charge"><input className="input" type="number" value={form.freight_min_charge_npr} onChange={(e) => set("freight_min_charge_npr", e.target.value)} /></Field>
              <Field label="Insurance % (of purchase+freight)"><input className="input" type="number" step="0.1" value={form.insurance_pct} onChange={(e) => set("insurance_pct", e.target.value)} /></Field>
            </div>
          </div>

          <div className="card space-y-3 p-4">
            <h2 className="text-sm font-semibold text-slate-700">3 · Customs & handling</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Field label="HS code"><input className="input" value={form.hs_code} onChange={(e) => set("hs_code", e.target.value)} placeholder="8516.60" /></Field>
              <Field label="Duty %"><input className="input" type="number" step="0.1" value={form.duty_pct} onChange={(e) => set("duty_pct", e.target.value)} /></Field>
              <Field label="VAT %"><input className="input" type="number" step="0.1" value={form.vat_pct} onChange={(e) => set("vat_pct", e.target.value)} /></Field>
              <Field label="Excise %"><input className="input" type="number" step="0.1" value={form.excise_pct} onChange={(e) => set("excise_pct", e.target.value)} /></Field>
              <Field label="Other levies %"><input className="input" type="number" step="0.1" value={form.other_levies_pct} onChange={(e) => set("other_levies_pct", e.target.value)} /></Field>
              <Field label="Clearance fee"><input className="input" type="number" value={form.clearance_fee_npr} onChange={(e) => set("clearance_fee_npr", e.target.value)} /></Field>
              <Field label="Nepal local transport"><input className="input" type="number" value={form.nepal_local_transport_npr} onChange={(e) => set("nepal_local_transport_npr", e.target.value)} /></Field>
              <Field label="Packaging / unit"><input className="input" type="number" value={form.packaging_per_unit_npr} onChange={(e) => set("packaging_per_unit_npr", e.target.value)} /></Field>
            </div>
            <p className="text-[11px] text-slate-400">Rates must come from the Nepal Customs tariff for your HS classification — nothing is hardcoded. CIF = purchase + freight + insurance; duty on CIF; excise on CIF+duty; VAT on CIF+duty+excise+levies.</p>
          </div>

          <div className="card space-y-3 p-4">
            <h2 className="text-sm font-semibold text-slate-700">4 · Selling assumptions (NPR)</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Field label="Selling price / unit"><input className="input" type="number" value={form.selling_price_npr} onChange={(e) => set("selling_price_npr", e.target.value)} /></Field>
              <Field label="Marketplace commission %"><input className="input" type="number" step="0.1" value={form.marketplace_commission_pct} onChange={(e) => set("marketplace_commission_pct", e.target.value)} /></Field>
              <Field label="Payment fee %"><input className="input" type="number" step="0.1" value={form.payment_fee_pct} onChange={(e) => set("payment_fee_pct", e.target.value)} /></Field>
              <Field label="Return allowance %"><input className="input" type="number" step="0.1" value={form.return_allowance_pct} onChange={(e) => set("return_allowance_pct", e.target.value)} /></Field>
              <Field label="Marketing / unit"><input className="input" type="number" value={form.marketing_cost_per_unit_npr} onChange={(e) => set("marketing_cost_per_unit_npr", e.target.value)} /></Field>
              <Field label="Delivery / unit"><input className="input" type="number" value={form.delivery_cost_per_unit_npr} onChange={(e) => set("delivery_cost_per_unit_npr", e.target.value)} /></Field>
              <Field label="Fixed overhead" hint="For break-even quantity"><input className="input" type="number" value={form.fixed_overhead_npr} onChange={(e) => set("fixed_overhead_npr", e.target.value)} /></Field>
              <Field label="Other costs"><input className="input" type="number" value={form.other_costs_npr} onChange={(e) => set("other_costs_npr", e.target.value)} /></Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Attach to product (optional)">
                <select className="input" value={productId} onChange={(e) => setProductId(e.target.value)}>
                  <option value="">None</option>
                  {(products?.items || []).map((p: any) => <option key={p.id} value={p.id}>#{p.id} {p.title.slice(0, 50)}</option>)}
                </select>
              </Field>
              <Field label="Label"><input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Kettle test batch" /></Field>
            </div>
            <button className="btn-primary w-full" onClick={() => calculate(true)} disabled={busy || !form.unit_price || !form.fx_rate_to_npr}>
              <Calculator className="h-4 w-4" /> Calculate & save (auditable)
            </button>
            {savedId && <p className="text-center text-[11px] text-slate-400">Saved as calculation #{savedId} — inputs and version stored.</p>}
          </div>
        </div>

        <div className="space-y-4">
          {!result ? (
            <div className="card flex h-64 items-center justify-center text-sm text-slate-400">Fill inputs and calculate to see three scenarios.</div>
          ) : (
            <>
              <div className="card p-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-700">Results</h2>
                  <Badge tone="estimated">estimated</Badge>
                </div>
                <Tabs active={scenario} onChange={setScenario} tabs={[
                  { id: "conservative", label: "Conservative" }, { id: "normal", label: "Normal" }, { id: "optimistic", label: "Optimistic" },
                ]} />
                {out && (
                  <div className="mt-4 space-y-4">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-xl bg-slate-50 p-3">
                        <div className="label">Landed / unit</div>
                        <div className="text-xl font-bold">{npr(out.per_unit_landed_cost_npr)}</div>
                      </div>
                      <div className={`rounded-xl p-3 ${out.net_contribution_per_unit_npr >= 0 ? "bg-emerald-50" : "bg-rose-50"}`}>
                        <div className="label">Net / unit</div>
                        <div className={`text-xl font-bold ${out.net_contribution_per_unit_npr >= 0 ? "text-emerald-700" : "text-rose-700"}`}>{npr(out.net_contribution_per_unit_npr)}</div>
                      </div>
                      <div className="rounded-xl bg-slate-50 p-3">
                        <div className="label">Net margin</div>
                        <div className="text-xl font-bold">{pct(out.net_profit_margin_pct)}</div>
                      </div>
                      <div className="rounded-xl bg-slate-50 p-3">
                        <div className="label">Total net profit</div>
                        <div className="text-xl font-bold">{npr(out.total_expected_net_profit_npr)}</div>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs text-slate-600">
                      {[
                        ["purchase_total_npr", "Purchase total"], ["international_freight_npr", "Intl freight"],
                        ["insurance_npr", "Insurance"], ["cif_value_npr", "CIF value"],
                        ["customs_duty_npr", "Customs duty"], ["excise_npr", "Excise"], ["vat_npr", "VAT"],
                        ["other_levies_npr", "Other levies"], ["clearance_fee_npr", "Clearance"],
                        ["nepal_local_transport_npr", "Local transport"], ["packaging_npr", "Packaging"],
                        ["total_landed_cost_npr", "Total landed"],
                        ["break_even_selling_price_npr", "Break-even price"],
                      ].map(([k, l]) => (
                        <div key={k} className="flex justify-between border-b border-slate-50 py-1">
                          <span className="text-slate-400">{l}</span><span className="tabular-nums font-medium">{npr(out[k])}</span>
                        </div>
                      ))}
                      <div className="flex justify-between border-b border-slate-50 py-1">
                        <span className="text-slate-400">Break-even qty</span><span className="tabular-nums font-medium">{out.break_even_quantity ?? "n/a"}</span>
                      </div>
                    </div>
                    {(out.warnings || []).map((w: string, i: number) => (
                      <p key={i} className="rounded bg-amber-50 px-2 py-1 text-[11px] text-amber-800">⚠ {w}</p>
                    ))}
                    <p className="text-[11px] text-slate-400">Engine v{result.version} · scenarios apply editable multipliers (conservative: sell ×0.90, costs ×1.10, FX ×1.03).</p>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
