"use client";

import { useState } from "react";
import { Plus, Trash2, Wallet } from "lucide-react";
import { useFetch } from "@/lib/hooks";
import { del, post } from "@/lib/api";
import { Badge, EmptyState, Field, Modal, Spinner } from "@/components/ui";
import { npr } from "@/lib/format";

export default function BudgetPage() {
  const { data: baskets, reload } = useFetch<any>("/api/baskets", 15000);
  const { data: products } = useFetch<any>("/api/products?page_size=100");
  const { data: settings } = useFetch<any>("/api/settings");
  const [selected, setSelected] = useState<number | null>(null);
  const activeId = selected ?? baskets?.items?.[0]?.id;
  const { data: ev, reload: reloadEv } = useFetch<any>(activeId ? `/api/baskets/${activeId}` : null, 15000);
  const [createOpen, setCreateOpen] = useState(false);
  const [itemOpen, setItemOpen] = useState(false);
  const [name, setName] = useState("");
  const [budget, setBudget] = useState("150000");
  const [item, setItem] = useState<any>({ product_id: "", test_quantity: 50, unit_landed_npr: "" });
  const [msg, setMsg] = useState("");

  async function createBasket() {
    setMsg("");
    try {
      const res = await post<any>("/api/baskets", { name, budget_npr: Number(budget) });
      setCreateOpen(false); setName("");
      await reload(); setSelected(res.id);
    } catch (e: any) { setMsg(e.message); }
  }
  async function addItem() {
    setMsg("");
    try {
      await post(`/api/baskets/${activeId}/items`, {
        product_id: Number(item.product_id), test_quantity: Number(item.test_quantity),
        unit_landed_npr: item.unit_landed_npr ? Number(item.unit_landed_npr) : undefined,
      });
      setItemOpen(false); setItem({ product_id: "", test_quantity: 50, unit_landed_npr: "" });
      reloadEv();
    } catch (e: any) { setMsg(e.message); }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-800">Budget Planner</h1>
          <p className="text-sm text-slate-500">Test baskets for NPR {npr(settings?.budget_min_npr ?? 100000)}–{npr(settings?.budget_max_npr ?? 200000)} inventory capital</p>
        </div>
        <button className="btn-primary" onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4" /> New basket</button>
      </div>

      {!baskets ? <Spinner /> : baskets.items.length === 0 ? (
        <div className="card"><EmptyState title="No test baskets yet" hint="Create a basket, add products with test quantities, and check capital requirements against your budget. Diversify — never all-in on one product." action={<button className="btn-primary mt-2" onClick={() => setCreateOpen(true)}><Wallet className="h-4 w-4" /> Create basket</button>} /></div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {baskets.items.map((b: any) => (
              <button key={b.id} onClick={() => setSelected(b.id)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${activeId === b.id ? "border-brand-400 bg-brand-50 text-brand-700" : "border-slate-200 bg-white text-slate-500"}`}>
                {b.name} · {npr(b.budget_npr)}
              </button>
            ))}
          </div>

          {ev && (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="card p-4"><div className="label">Budget</div><div className="text-xl font-bold">{npr(ev.budget_npr)}</div></div>
                <div className={`card p-4 ${ev.exceeds_budget_normal ? "border-rose-300" : ""}`}>
                  <div className="label">Required (normal)</div>
                  <div className={`text-xl font-bold ${ev.exceeds_budget_normal ? "text-rose-600" : ""}`}>{npr(ev.totals?.required_capital_normal_npr)}</div>
                  <div className="text-[11px] text-slate-400">remaining {npr(ev.totals?.remaining_budget_normal_npr)}</div>
                </div>
                <div className={`card p-4 ${ev.exceeds_budget_conservative ? "border-amber-300" : ""}`}>
                  <div className="label">Required (conservative)</div>
                  <div className={`text-xl font-bold ${ev.exceeds_budget_conservative ? "text-amber-600" : ""}`}>{npr(ev.totals?.required_capital_conservative_npr)}</div>
                  <div className="text-[11px] text-slate-400">remaining {npr(ev.totals?.remaining_budget_conservative_npr)}</div>
                </div>
                <div className="card p-4"><div className="label">Potential net contribution</div><div className="text-xl font-bold text-emerald-700">{npr(ev.totals?.potential_net_contribution_npr)}</div><div className="text-[11px] text-slate-400">if all units sell at assumed price</div></div>
              </div>

              {(ev.warnings || []).length > 0 && (
                <div className="space-y-1">
                  {ev.warnings.map((w: string, i: number) => <p key={i} className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">⚠ {w}</p>)}
                </div>
              )}

              <div className="card overflow-x-auto">
                <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                  <h2 className="text-sm font-semibold text-slate-700">{ev.name}</h2>
                  <div className="flex gap-2">
                    <button className="btn-secondary text-xs" onClick={() => setItemOpen(true)}><Plus className="h-3 w-3" /> Add product</button>
                    <button className="btn-ghost text-xs text-rose-600" onClick={async () => { await del(`/api/baskets/${activeId}`); setSelected(null); reload(); }}><Trash2 className="h-3 w-3" /> Delete basket</button>
                  </div>
                </div>
                <table className="w-full min-w-[800px]">
                  <thead className="bg-slate-50"><tr>
                    <th className="th">Product</th><th className="th">Test qty</th><th className="th">MOQ</th>
                    <th className="th">Landed/unit</th><th className="th">Capital (normal)</th><th className="th">Capital (cons.)</th>
                    <th className="th">Potential revenue</th><th className="th">Potential net</th><th className="th">Risk</th><th className="th"></th>
                  </tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {(ev.items || []).map((r: any) => (
                      <tr key={r.item_id}>
                        <td className="td max-w-64 text-xs font-medium">{r.product}</td>
                        {r.status !== "ok" ? (
                          <td className="td text-xs text-amber-700" colSpan={8}>{r.reason}</td>
                        ) : (
                          <>
                            <td className="td text-xs">{r.test_quantity}</td>
                            <td className="td text-xs">{r.moq ?? "—"}</td>
                            <td className="td text-xs">{npr(r.unit_landed_normal_npr)}</td>
                            <td className="td text-xs font-semibold">{npr(r.capital_normal_npr)}</td>
                            <td className="td text-xs">{npr(r.capital_conservative_npr)}</td>
                            <td className="td text-xs">{npr(r.potential_revenue_npr)}</td>
                            <td className="td text-xs">{npr(r.potential_net_contribution_npr)}</td>
                            <td className="td"><Badge tone={r.inventory_risk === "low" ? "ok" : r.inventory_risk === "medium" ? "paused" : "failed"}>{r.inventory_risk}</Badge></td>
                          </>
                        )}
                        <td className="td"><button className="text-slate-300 hover:text-rose-500" onClick={async () => { await del(`/api/baskets/${activeId}/items/${r.item_id}`); reloadEv(); }}><Trash2 className="h-3.5 w-3.5" /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {(ev.items || []).length === 0 && <p className="py-8 text-center text-sm text-slate-400">Basket is empty — add products to plan capital.</p>}
              </div>
            </>
          )}
        </>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="New test basket">
        <div className="space-y-3">
          <Field label="Basket name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. First test batch — kitchen" /></Field>
          <Field label="Budget (NPR)"><input className="input" type="number" value={budget} onChange={(e) => setBudget(e.target.value)} /></Field>
          {msg && <p className="text-xs text-rose-600">{msg}</p>}
          <button className="btn-primary w-full" onClick={createBasket} disabled={!name}>Create</button>
        </div>
      </Modal>

      <Modal open={itemOpen} onClose={() => setItemOpen(false)} title="Add product to basket">
        <div className="space-y-3">
          <Field label="Product">
            <select className="input" value={item.product_id} onChange={(e) => setItem({ ...item, product_id: e.target.value })}>
              <option value="">Choose…</option>
              {(products?.items || []).map((p: any) => <option key={p.id} value={p.id}>#{p.id} {p.title.slice(0, 60)}</option>)}
            </select>
          </Field>
          <Field label="Test quantity" hint="Raised to supplier MOQ automatically if lower"><input className="input" type="number" min={1} value={item.test_quantity} onChange={(e) => setItem({ ...item, test_quantity: e.target.value })} /></Field>
          <Field label="Override landed cost / unit (NPR)" hint="Leave empty to use latest calculation"><input className="input" type="number" value={item.unit_landed_npr} onChange={(e) => setItem({ ...item, unit_landed_npr: e.target.value })} /></Field>
          {msg && <p className="text-xs text-rose-600">{msg}</p>}
          <button className="btn-primary w-full" onClick={addItem} disabled={!item.product_id}>Add to basket</button>
        </div>
      </Modal>
    </div>
  );
}
