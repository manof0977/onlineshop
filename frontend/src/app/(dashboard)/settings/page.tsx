"use client";

import { useEffect, useState } from "react";
import { Plus, Save, Trash2 } from "lucide-react";
import { useFetch } from "@/lib/hooks";
import { del, post, put } from "@/lib/api";
import { Badge, DemoTag, Field, Modal, Spinner, Tabs } from "@/components/ui";
import CsvImport from "@/components/CsvImport";
import { dt } from "@/lib/format";

const FACTOR_LABELS: Record<string, string> = {
  nepal_demand: "Nepal demand signals", trends_growth: "Google Trends growth", competition: "Nepal competition",
  net_margin: "Estimated net profit margin", price_advantage: "China supplier price advantage",
  size_weight: "Shipping size & weight", seasonality: "Seasonality & durability", confidence: "Supplier & data confidence",
};

export default function SettingsPage() {
  const { data: settings, reload } = useFetch<any>("/api/settings");
  const { data: cats, reload: reloadCats } = useFetch<any>("/api/categories");
  const { data: rates, reload: reloadRates } = useFetch<any>("/api/rates");
  const { data: users } = useFetch<any>("/api/auth/users");
  const [tab, setTab] = useState("general");
  const [form, setForm] = useState<any>(null);
  const [weights, setWeights] = useState<any>(null);
  const [limits, setLimits] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [catOpen, setCatOpen] = useState(false);
  const [catName, setCatName] = useState("");
  const [kwForm, setKwForm] = useState<any>({ category_id: "", text: "", language: "en" });
  const [fxForm, setFxForm] = useState<any>({ base: "CNY", quote: "NPR", rate: "", rate_date: new Date().toISOString().slice(0, 10), source_name: "", source_url: "", verified: false });
  const [hsForm, setHsForm] = useState<any>({ code: "", description: "", verified: false });
  const [customsForm, setCustomsForm] = useState<any>({ hs_code: "", duty_pct: "", vat_pct: "", excise_pct: 0, effective_date: new Date().toISOString().slice(0, 10), source_name: "", source_url: "", verified: false, notes: "" });
  const [shipForm, setShipForm] = useState<any>({ mode: "air", route: "CN->NP", rate_per_kg: "", currency: "USD", min_charge: "", effective_date: new Date().toISOString().slice(0, 10), source_name: "", verified: false });
  const [userOpen, setUserOpen] = useState(false);
  const [userForm, setUserForm] = useState<any>({ email: "", password: "", full_name: "", role: "analyst" });

  useEffect(() => {
    if (settings && !form) {
      setForm({ ...settings });
      setWeights({ ...settings.scoring_weights });
      setLimits({ ...settings.resource_limits });
    }
  }, [settings, form]);

  async function saveGeneral() {
    setBusy(true); setMsg("");
    try {
      await put("/api/settings", {
        research_mode: form.research_mode, research_depth: form.research_depth,
        nepal_product_limit: form.nepal_product_limit ? Number(form.nepal_product_limit) : undefined,
        clear_nepal_limit: !form.nepal_product_limit,
        primary_currency: form.primary_currency, timezone: form.timezone,
        budget_min_npr: Number(form.budget_min_npr), budget_max_npr: Number(form.budget_max_npr),
        deep_research_threshold: Number(form.deep_research_threshold),
        allow_duplicate_scans: form.allow_duplicate_scans,
        resource_limits: Object.fromEntries(Object.entries(limits).map(([k, v]) => [k, Number(v)])),
      });
      setMsg("Settings saved.");
      reload();
    } catch (e: any) { setMsg(e.message); }
    finally { setBusy(false); }
  }

  async function saveWeights() {
    setBusy(true); setMsg("");
    try {
      const w = Object.fromEntries(Object.entries(weights).map(([k, v]) => [k, Number(v)]));
      await put("/api/settings", { scoring_weights: w });
      setMsg("Scoring weights saved (must sum to 100).");
      reload();
    } catch (e: any) { setMsg(e.message); }
    finally { setBusy(false); }
  }

  const weightSum = weights ? Object.values(weights).reduce((a: any, b: any) => a + Number(b || 0), 0) as number : 0;

  async function addCategory() {
    setMsg("");
    try { await post("/api/categories", { name: catName }); setCatOpen(false); setCatName(""); reloadCats(); }
    catch (e: any) { setMsg(e.message); }
  }
  async function addKeyword() {
    setMsg("");
    try { await post("/api/categories/keywords", { ...kwForm, category_id: Number(kwForm.category_id) }); setKwForm({ ...kwForm, text: "" }); reloadCats(); }
    catch (e: any) { setMsg(e.message); }
  }
  async function addFx() {
    setMsg("");
    try { await post("/api/rates/fx", { ...fxForm, rate: Number(fxForm.rate) }); setFxForm({ ...fxForm, rate: "" }); reloadRates(); }
    catch (e: any) { setMsg(e.message); }
  }
  async function addHs() {
    setMsg("");
    try { await post("/api/rates/hs", hsForm); setHsForm({ code: "", description: "", verified: false }); reloadRates(); }
    catch (e: any) { setMsg(e.message); }
  }
  async function addCustoms() {
    setMsg("");
    try {
      await post("/api/rates/customs", { ...customsForm, duty_pct: Number(customsForm.duty_pct), vat_pct: Number(customsForm.vat_pct), excise_pct: Number(customsForm.excise_pct || 0) });
      setCustomsForm({ ...customsForm, duty_pct: "", vat_pct: "" }); reloadRates();
    } catch (e: any) { setMsg(e.message); }
  }
  async function addShip() {
    setMsg("");
    try {
      await post("/api/rates/shipping", { ...shipForm, rate_per_kg: Number(shipForm.rate_per_kg), min_charge: shipForm.min_charge ? Number(shipForm.min_charge) : undefined });
      setShipForm({ ...shipForm, rate_per_kg: "" }); reloadRates();
    } catch (e: any) { setMsg(e.message); }
  }
  async function addUser() {
    setMsg("");
    try { await post("/api/auth/users", userForm); setUserOpen(false); setUserForm({ email: "", password: "", full_name: "", role: "analyst" }); }
    catch (e: any) { setMsg(e.message); }
  }

  if (!settings || !form) return <Spinner />;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-800">Settings</h1>
        <p className="text-sm text-slate-500">Research configuration, scoring, categories, reference data, and users</p>
      </div>
      {msg && <p className="rounded-lg bg-brand-50 px-3 py-2 text-xs text-brand-700">{msg}</p>}

      <Tabs active={tab} onChange={setTab} tabs={[
        { id: "general", label: "General & resources" },
        { id: "scoring", label: "Scoring weights" },
        { id: "categories", label: "Categories & keywords" },
        { id: "rates", label: "FX · Customs · Shipping" },
        { id: "users", label: "Users & audit" },
      ]} />

      {tab === "general" && (
        <div className="card space-y-4 p-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Research mode">
              <select className="input" value={form.research_mode} onChange={(e) => setForm({ ...form, research_mode: e.target.value })}>
                <option value="manual">Manual trigger</option><option value="scheduled">Scheduled (via Celery Beat)</option>
              </select>
            </Field>
            <Field label="Research depth">
              <select className="input" value={form.research_depth} onChange={(e) => setForm({ ...form, research_depth: e.target.value })}>
                <option value="balanced">Balanced</option><option value="deep">Deep</option>
              </select>
            </Field>
            <Field label="Nepal product limit" hint="Empty = unlimited within resource caps">
              <input className="input" type="number" value={form.nepal_product_limit ?? ""} onChange={(e) => setForm({ ...form, nepal_product_limit: e.target.value })} placeholder="Unlimited" />
            </Field>
            <Field label="Primary currency"><input className="input" value={form.primary_currency} onChange={(e) => setForm({ ...form, primary_currency: e.target.value })} /></Field>
            <Field label="Timezone"><input className="input" value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} /></Field>
            <Field label="Deep-research threshold (0–100)">
              <input className="input" type="number" value={form.deep_research_threshold} onChange={(e) => setForm({ ...form, deep_research_threshold: e.target.value })} />
            </Field>
            <Field label="Budget min (NPR)"><input className="input" type="number" value={form.budget_min_npr} onChange={(e) => setForm({ ...form, budget_min_npr: e.target.value })} /></Field>
            <Field label="Budget max (NPR)"><input className="input" type="number" value={form.budget_max_npr} onChange={(e) => setForm({ ...form, budget_max_npr: e.target.value })} /></Field>
            <Field label="Purchasing decision"><input className="input" value="Manual approval required" disabled /></Field>
          </div>
          <div className="border-t border-slate-100 pt-4">
            <div className="label">Resource limits</div>
            <div className="grid gap-3 sm:grid-cols-4">
              <Field label="Max runtime (s)"><input className="input" type="number" value={limits.max_runtime_seconds} onChange={(e) => setLimits({ ...limits, max_runtime_seconds: e.target.value })} /></Field>
              <Field label="Max requests"><input className="input" type="number" value={limits.max_requests} onChange={(e) => setLimits({ ...limits, max_requests: e.target.value })} /></Field>
              <Field label="Browser concurrency"><input className="input" type="number" value={limits.browser_concurrency} onChange={(e) => setLimits({ ...limits, browser_concurrency: e.target.value })} /></Field>
              <Field label="Per-domain interval (s)"><input className="input" type="number" step="0.5" value={limits.per_domain_min_interval_seconds} onChange={(e) => setLimits({ ...limits, per_domain_min_interval_seconds: e.target.value })} /></Field>
              <Field label="Max pages / keyword"><input className="input" type="number" value={limits.max_pages_per_keyword} onChange={(e) => setLimits({ ...limits, max_pages_per_keyword: e.target.value })} /></Field>
            </div>
            <p className="mt-2 text-[11px] text-slate-400">"Unlimited" discovery continues through eligible categories and pagination until coverage completes or these caps are hit — never infinite execution. Scans are resumable.</p>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={form.allow_duplicate_scans} onChange={(e) => setForm({ ...form, allow_duplicate_scans: e.target.checked })} />
            Allow duplicate simultaneous scans (off by default)
          </label>
          <button className="btn-primary" onClick={saveGeneral} disabled={busy}><Save className="h-4 w-4" /> Save settings</button>
        </div>
      )}

      {tab === "scoring" && (
        <div className="card space-y-4 p-5">
          <p className="text-xs text-slate-500">Weights must total 100. Factors are normalized before combining; missing data contributes zero and lowers confidence.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {Object.entries(weights).map(([k, v]: any) => (
              <Field key={k} label={`${FACTOR_LABELS[k] || k} (${v})`}>
                <input type="range" min={0} max={50} value={v} className="w-full accent-brand-600"
                  onChange={(e) => setWeights({ ...weights, [k]: Number(e.target.value) })} />
              </Field>
            ))}
          </div>
          <div className={`text-sm font-semibold ${weightSum === 100 ? "text-emerald-600" : "text-rose-600"}`}>Total: {weightSum} / 100</div>
          <button className="btn-primary" onClick={saveWeights} disabled={busy || weightSum !== 100}><Save className="h-4 w-4" /> Save weights</button>
        </div>
      )}

      {tab === "categories" && (
        <div className="space-y-4">
          <div className="card p-4">
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Add keyword">
                <select className="input w-56" value={kwForm.category_id} onChange={(e) => setKwForm({ ...kwForm, category_id: e.target.value })}>
                  <option value="">Category…</option>
                  {(cats?.items || []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
              <Field label="Keyword"><input className="input w-56" value={kwForm.text} onChange={(e) => setKwForm({ ...kwForm, text: e.target.value })} /></Field>
              <Field label="Language">
                <select className="input w-24" value={kwForm.language} onChange={(e) => setKwForm({ ...kwForm, language: e.target.value })}>
                  <option value="en">en</option><option value="zh">zh</option><option value="ne">ne</option>
                </select>
              </Field>
              <button className="btn-primary" onClick={addKeyword} disabled={!kwForm.category_id || !kwForm.text}><Plus className="h-4 w-4" /> Add</button>
              <button className="btn-secondary" onClick={() => setCatOpen(true)}><Plus className="h-4 w-4" /> New category</button>
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {(cats?.items || []).map((c: any) => (
              <div key={c.id} className="card p-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-700">{c.name}</span>
                  <div className="flex items-center gap-1">
                    <Badge tone={c.is_active ? "ok" : "skipped"}>{c.is_active ? "active" : "inactive"}</Badge>
                    <button className="text-slate-300 hover:text-rose-500" title="Delete/deactivate"
                      onClick={async () => { await del(`/api/categories/${c.id}`); reloadCats(); }}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {c.keywords.map((k: any) => (
                    <span key={k.id} className="group inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                      {k.text} <span className="text-slate-400">{k.language}</span>
                      <button className="hidden text-rose-400 group-hover:inline" onClick={async () => { await del(`/api/categories/keywords/${k.id}`); reloadCats(); }}>×</button>
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "rates" && (
        <div className="space-y-4">
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
            <b>No universal rates are hardcoded.</b> Add dated, sourced rates: FX from Nepal Rastra Bank or your bank, duty/VAT/excise from the Nepal Customs tariff for each HS code, freight from your forwarder's quotation. Mark verified only when documented. AI-suggested HS codes always require manual verification.
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <div className="card space-y-3 p-4">
              <h3 className="text-sm font-semibold text-slate-700">Add FX rate</h3>
              <div className="grid grid-cols-3 gap-2">
                <Field label="Base"><input className="input" value={fxForm.base} onChange={(e) => setFxForm({ ...fxForm, base: e.target.value })} /></Field>
                <Field label="Quote"><input className="input" value={fxForm.quote} onChange={(e) => setFxForm({ ...fxForm, quote: e.target.value })} /></Field>
                <Field label="Rate"><input className="input" type="number" step="0.0001" value={fxForm.rate} onChange={(e) => setFxForm({ ...fxForm, rate: e.target.value })} /></Field>
                <Field label="Date"><input className="input" type="date" value={fxForm.rate_date} onChange={(e) => setFxForm({ ...fxForm, rate_date: e.target.value })} /></Field>
                <Field label="Source name"><input className="input" value={fxForm.source_name} onChange={(e) => setFxForm({ ...fxForm, source_name: e.target.value })} placeholder="Nepal Rastra Bank" /></Field>
                <Field label="Source URL"><input className="input" value={fxForm.source_url} onChange={(e) => setFxForm({ ...fxForm, source_url: e.target.value })} /></Field>
              </div>
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={fxForm.verified} onChange={(e) => setFxForm({ ...fxForm, verified: e.target.checked })} /> Verified</label>
              <button className="btn-primary" onClick={addFx} disabled={!fxForm.rate || !fxForm.source_name}><Plus className="h-4 w-4" /> Add FX rate</button>
              <div className="max-h-40 overflow-y-auto text-xs">
                {(rates?.fx || []).map((r: any) => (
                  <div key={r.id} className="flex justify-between border-b border-slate-50 py-1">
                    <span>{r.base}/{r.quote} = {r.rate}</span>
                    <span className="text-slate-400">{r.rate_date} · {r.source_name} {r.verified && <Badge tone="verified">verified</Badge>}</span>
                  </div>
                ))}
                {(rates?.fx || []).length === 0 && <p className="py-2 text-slate-400">No FX rates stored — landed-cost automation needs at least CNY→NPR.</p>}
              </div>
            </div>

            <div className="card space-y-3 p-4">
              <h3 className="text-sm font-semibold text-slate-700">Add customs rate (per HS code)</h3>
              <div className="grid grid-cols-3 gap-2">
                <Field label="HS code"><input className="input" value={customsForm.hs_code} onChange={(e) => setCustomsForm({ ...customsForm, hs_code: e.target.value })} placeholder="8516.60" /></Field>
                <Field label="Duty %"><input className="input" type="number" value={customsForm.duty_pct} onChange={(e) => setCustomsForm({ ...customsForm, duty_pct: e.target.value })} /></Field>
                <Field label="VAT %"><input className="input" type="number" value={customsForm.vat_pct} onChange={(e) => setCustomsForm({ ...customsForm, vat_pct: e.target.value })} /></Field>
                <Field label="Excise %"><input className="input" type="number" value={customsForm.excise_pct} onChange={(e) => setCustomsForm({ ...customsForm, excise_pct: e.target.value })} /></Field>
                <Field label="Effective date"><input className="input" type="date" value={customsForm.effective_date} onChange={(e) => setCustomsForm({ ...customsForm, effective_date: e.target.value })} /></Field>
                <Field label="Source"><input className="input" value={customsForm.source_name} onChange={(e) => setCustomsForm({ ...customsForm, source_name: e.target.value })} placeholder="Nepal Customs tariff 2082/83" /></Field>
              </div>
              <Field label="Source URL / reference"><input className="input" value={customsForm.source_url} onChange={(e) => setCustomsForm({ ...customsForm, source_url: e.target.value })} /></Field>
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={customsForm.verified} onChange={(e) => setCustomsForm({ ...customsForm, verified: e.target.checked })} /> Verified against official tariff</label>
              <button className="btn-primary" onClick={addCustoms} disabled={!customsForm.hs_code || customsForm.duty_pct === "" || customsForm.vat_pct === "" || !customsForm.source_name}><Plus className="h-4 w-4" /> Add customs rate</button>
              <div className="max-h-40 overflow-y-auto text-xs">
                {(rates?.customs || []).map((r: any) => (
                  <div key={r.id} className="flex justify-between border-b border-slate-50 py-1">
                    <span>HS {r.hs_code}: duty {r.duty_pct}% · VAT {r.vat_pct}%{r.excise_pct ? ` · excise ${r.excise_pct}%` : ""}</span>
                    <span className="text-slate-400">{r.effective_date} {r.verified ? <Badge tone="verified">verified</Badge> : <Badge tone="unverified">unverified</Badge>}</span>
                  </div>
                ))}
                {(rates?.customs || []).length === 0 && <p className="py-2 text-slate-400">No customs rates stored.</p>}
              </div>
            </div>

            <div className="card space-y-3 p-4">
              <h3 className="text-sm font-semibold text-slate-700">Add shipping rate</h3>
              <div className="grid grid-cols-3 gap-2">
                <Field label="Mode">
                  <select className="input" value={shipForm.mode} onChange={(e) => setShipForm({ ...shipForm, mode: e.target.value })}>
                    <option value="air">air</option><option value="sea">sea</option><option value="land">land</option><option value="courier">courier</option>
                  </select>
                </Field>
                <Field label="Rate / kg"><input className="input" type="number" step="0.01" value={shipForm.rate_per_kg} onChange={(e) => setShipForm({ ...shipForm, rate_per_kg: e.target.value })} /></Field>
                <Field label="Currency"><select className="input" value={shipForm.currency} onChange={(e) => setShipForm({ ...shipForm, currency: e.target.value })}><option>USD</option><option>CNY</option><option>NPR</option></select></Field>
                <Field label="Min charge"><input className="input" type="number" value={shipForm.min_charge} onChange={(e) => setShipForm({ ...shipForm, min_charge: e.target.value })} /></Field>
                <Field label="Effective date"><input className="input" type="date" value={shipForm.effective_date} onChange={(e) => setShipForm({ ...shipForm, effective_date: e.target.value })} /></Field>
                <Field label="Source"><input className="input" value={shipForm.source_name} onChange={(e) => setShipForm({ ...shipForm, source_name: e.target.value })} placeholder="Forwarder quote ref" /></Field>
              </div>
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={shipForm.verified} onChange={(e) => setShipForm({ ...shipForm, verified: e.target.checked })} /> Verified quotation</label>
              <button className="btn-primary" onClick={addShip} disabled={!shipForm.rate_per_kg || !shipForm.source_name}><Plus className="h-4 w-4" /> Add shipping rate</button>
              <div className="max-h-40 overflow-y-auto text-xs">
                {(rates?.shipping || []).map((r: any) => (
                  <div key={r.id} className="flex justify-between border-b border-slate-50 py-1">
                    <span>{r.mode} {r.route}: {r.rate_per_kg} {r.currency}/kg</span>
                    <span className="text-slate-400">{r.effective_date} · {r.source_name}</span>
                  </div>
                ))}
                {(rates?.shipping || []).length === 0 && <p className="py-2 text-slate-400">No shipping rates stored.</p>}
              </div>
            </div>

            <div className="card space-y-3 p-4">
              <h3 className="text-sm font-semibold text-slate-700">HS codes & CSV imports</h3>
              <div className="grid grid-cols-2 gap-2">
                <Field label="HS code"><input className="input" value={hsForm.code} onChange={(e) => setHsForm({ ...hsForm, code: e.target.value })} /></Field>
                <Field label="Description"><input className="input" value={hsForm.description} onChange={(e) => setHsForm({ ...hsForm, description: e.target.value })} /></Field>
              </div>
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={hsForm.verified} onChange={(e) => setHsForm({ ...hsForm, verified: e.target.checked })} /> Verified classification</label>
              <button className="btn-secondary" onClick={addHs} disabled={!hsForm.code}><Plus className="h-4 w-4" /> Add HS code</button>
              <div className="max-h-32 overflow-y-auto text-xs">
                {(rates?.hs_codes || []).map((h: any) => (
                  <div key={h.id} className="flex items-center justify-between border-b border-slate-50 py-1">
                    <span>{h.code} — {h.description?.slice(0, 40)} {h.ai_suggested && <Badge tone="estimated">AI suggested</Badge>}</span>
                    <button className="text-[10px] text-brand-600 hover:underline" onClick={async () => { await put(`/api/rates/hs/${h.id}`, { verified: !h.verified }); reloadRates(); }}>
                      {h.verified ? "verified ✓" : "mark verified"}
                    </button>
                  </div>
                ))}
              </div>
              <div className="border-t border-slate-100 pt-3">
                <CsvImport importType="fx" onImported={reloadRates} title="Bulk FX CSV" />
              </div>
              <div className="border-t border-slate-100 pt-3">
                <CsvImport importType="customs" onImported={reloadRates} title="Bulk customs CSV" />
              </div>
              <div className="border-t border-slate-100 pt-3">
                <CsvImport importType="shipping" onImported={reloadRates} title="Bulk shipping CSV" />
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === "users" && (
        <div className="space-y-4">
          <div className="card p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-700">Users</h3>
              <button className="btn-secondary text-xs" onClick={() => setUserOpen(true)}><Plus className="h-3 w-3" /> Add user</button>
            </div>
            <table className="mt-2 w-full">
              <thead className="bg-slate-50"><tr><th className="th">Email</th><th className="th">Name</th><th className="th">Role</th><th className="th">Active</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {(users?.items || []).map((u: any) => (
                  <tr key={u.id}>
                    <td className="td text-xs">{u.email}</td><td className="td text-xs">{u.full_name}</td>
                    <td className="td"><Badge tone={u.role === "admin" ? "verified" : "pending"}>{u.role}</Badge></td>
                    <td className="td text-xs">{u.is_active ? "yes" : "no"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[11px] text-slate-400">Roles: admin (full), analyst (research & data entry), viewer (read-only). Passwords are PBKDF2-hashed; sessions use short-lived JWT bearer tokens.</p>
          </div>
          <AuditPanel />
          <div className="card border-violet-200 p-4">
            <h3 className="text-sm font-semibold text-violet-700">Synthetic demo data</h3>
            <p className="mt-1 text-xs text-slate-500">
              Records imported with the demo flag are tagged <DemoTag isDemo={true} /> everywhere. Remove all of them in one click — real (non-demo) records are never touched.
            </p>
            <button className="btn-danger mt-3 text-xs" onClick={async () => {
              if (!confirm("Delete ALL synthetic/demo records? Real data is kept.")) return;
              try { const r = await post<any>("/api/admin/purge-demo"); setMsg(`Purged demo data: ${JSON.stringify(r.purged)}`); }
              catch (e: any) { setMsg(e.message); }
            }}>
              <Trash2 className="h-3.5 w-3.5" /> Purge demo data
            </button>
          </div>
        </div>
      )}

      <Modal open={catOpen} onClose={() => setCatOpen(false)} title="New category">
        <div className="space-y-3">
          <Field label="Category name"><input className="input" value={catName} onChange={(e) => setCatName(e.target.value)} /></Field>
          <button className="btn-primary w-full" onClick={addCategory} disabled={!catName}>Create</button>
        </div>
      </Modal>

      <Modal open={userOpen} onClose={() => setUserOpen(false)} title="Add user">
        <div className="space-y-3">
          <Field label="Email"><input className="input" type="email" value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} /></Field>
          <Field label="Full name"><input className="input" value={userForm.full_name} onChange={(e) => setUserForm({ ...userForm, full_name: e.target.value })} /></Field>
          <Field label="Password (min 8)"><input className="input" type="password" value={userForm.password} onChange={(e) => setUserForm({ ...userForm, password: e.target.value })} /></Field>
          <Field label="Role">
            <select className="input" value={userForm.role} onChange={(e) => setUserForm({ ...userForm, role: e.target.value })}>
              <option value="admin">admin</option><option value="analyst">analyst</option><option value="viewer">viewer</option>
            </select>
          </Field>
          {msg && <p className="text-xs text-rose-600">{msg}</p>}
          <button className="btn-primary w-full" onClick={addUser} disabled={!userForm.email || !userForm.password}>Create user</button>
        </div>
      </Modal>
    </div>
  );
}

function AuditPanel() {
  const { data } = useFetch<any>("/api/audit?page_size=30", 30000);
  return (
    <div className="card p-4">
      <h3 className="text-sm font-semibold text-slate-700">Audit log (recent)</h3>
      <div className="mt-2 max-h-80 overflow-y-auto">
        <table className="w-full">
          <thead className="bg-slate-50"><tr><th className="th">Action</th><th className="th">Entity</th><th className="th">User</th><th className="th">When</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {(data?.items || []).map((a: any) => (
              <tr key={a.id}>
                <td className="td font-mono text-[11px]">{a.action}</td>
                <td className="td text-xs">{a.entity} {a.entity_id}</td>
                <td className="td text-xs">{a.user_id ?? "system"}</td>
                <td className="td text-xs">{dt(a.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
