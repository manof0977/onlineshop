"use client";

import { useState } from "react";
import { PlugZap, KeyRound, Settings2 } from "lucide-react";
import { useFetch } from "@/lib/hooks";
import { post, put } from "@/lib/api";
import { Badge, Field, Modal, Spinner } from "@/components/ui";
import { ago, dt } from "@/lib/format";

export default function SourcesPage() {
  const { data, reload, loading } = useFetch<any>("/api/sources", 15000);
  const [testing, setTesting] = useState<number | null>(null);
  const [results, setResults] = useState<Record<string, any>>({});
  const [configOpen, setConfigOpen] = useState<any>(null);
  const [configText, setConfigText] = useState("");
  const [credOpen, setCredOpen] = useState<any>(null);
  const [cred, setCred] = useState({ label: "", value: "" });
  const [msg, setMsg] = useState("");

  async function test(s: any) {
    setTesting(s.id);
    try {
      const r = await post<any>(`/api/sources/${s.id}/test`);
      setResults((prev) => ({ ...prev, [s.key]: r }));
      reload();
    } catch (e: any) {
      setResults((prev) => ({ ...prev, [s.key]: { status: "error", message: e.message } }));
    } finally { setTesting(null); }
  }

  async function saveConfig() {
    setMsg("");
    try {
      const parsed = configText ? JSON.parse(configText) : {};
      await put(`/api/sources/${configOpen.id}`, { config: parsed, enabled: configOpen.enabled });
      setConfigOpen(null);
      reload();
    } catch (e: any) { setMsg(e.message); }
  }

  async function saveCred() {
    setMsg("");
    try {
      await post(`/api/sources/${credOpen.id}/credentials`, cred);
      setCredOpen(null); setCred({ label: "", value: "" });
      reload();
    } catch (e: any) { setMsg(e.message); }
  }

  if (loading) return <Spinner />;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-800">Source Management</h1>
        <p className="text-sm text-slate-500">Connector health, access status, configuration, and encrypted credentials</p>
      </div>
      <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs text-slate-500">
        Connectors respect robots.txt and site terms. Public HTML collection is <b>disabled by default</b> (ALLOW_PUBLIC_SCRAPING policy) and never bypasses CAPTCHAs, logins, or anti-bot walls.
        Restricted sources show honest statuses; CSV import and manual entry always work. Credentials are stored encrypted and never displayed.
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {(data?.items || []).map((s: any) => {
          const r = results[s.key];
          return (
            <div key={s.id} className="card flex flex-col p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-800">{s.name}</span>
                    {s.is_unofficial && <Badge tone="restricted">unofficial</Badge>}
                  </div>
                  <div className="text-[11px] text-slate-400">{s.kind} · {s.access_mode} · <span className="font-mono">{s.key}</span></div>
                </div>
                <Badge tone={s.enabled ? s.access_status : "skipped"}>{s.enabled ? s.access_status : "disabled"}</Badge>
              </div>
              <p className="mt-2 flex-1 text-[11px] leading-relaxed text-slate-500">{s.notes}</p>
              <div className="mt-2 space-y-0.5 text-[11px] text-slate-400">
                <div>Last success: {s.last_success_at ? `${dt(s.last_success_at)} (${ago(s.last_success_at)})` : "never"}</div>
                <div>Last failure: {s.last_failure_at ? ago(s.last_failure_at) : "never"}</div>
                {s.last_error && <div className="line-clamp-2 text-rose-500" title={s.last_error}>Error: {s.last_error}</div>}
                {s.rate_limit_state?.last_429_at && <div className="text-amber-600">Rate-limited at {dt(s.rate_limit_state.last_429_at)}</div>}
                {s.credentials?.length > 0 && <div>Credentials: {s.credentials.join(", ")} (encrypted)</div>}
              </div>
              {r && (
                <div className={`mt-2 rounded-lg px-2 py-1.5 text-[11px] ${r.status === "ok" ? "bg-emerald-50 text-emerald-700" : "bg-orange-50 text-orange-700"}`}>
                  Test: <b>{r.status}</b> — {r.message}
                </div>
              )}
              <div className="mt-3 flex flex-wrap gap-1.5">
                <button className="btn-secondary px-2.5 py-1 text-xs" onClick={() => test(s)} disabled={testing === s.id}>
                  <PlugZap className="h-3 w-3" /> {testing === s.id ? "Testing…" : "Test connection"}
                </button>
                <button className="btn-ghost px-2.5 py-1 text-xs" onClick={() => { setConfigOpen(s); setConfigText(JSON.stringify(s.config || {}, null, 2)); }}>
                  <Settings2 className="h-3 w-3" /> Configure
                </button>
                <button className="btn-ghost px-2.5 py-1 text-xs" onClick={() => setCredOpen(s)}>
                  <KeyRound className="h-3 w-3" /> Credential
                </button>
                <button className={`btn-ghost px-2.5 py-1 text-xs ${s.enabled ? "text-rose-600" : "text-emerald-600"}`}
                  onClick={async () => { await put(`/api/sources/${s.id}`, { enabled: !s.enabled }); reload(); }}>
                  {s.enabled ? "Disable" : "Enable"}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <Modal open={!!configOpen} onClose={() => setConfigOpen(null)} title={`Configure ${configOpen?.name}`}>
        <div className="space-y-3">
          <Field label="Configuration JSON" hint='e.g. {"search_url_template": "https://site.com/search?q={query}&page={page}", "region": "NP"}'>
            <textarea className="input font-mono text-xs" rows={8} value={configText} onChange={(e) => setConfigText(e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={configOpen?.enabled ?? true} onChange={(e) => setConfigOpen({ ...configOpen, enabled: e.target.checked })} /> Enabled
          </label>
          {msg && <p className="text-xs text-rose-600">{msg}</p>}
          <button className="btn-primary w-full" onClick={saveConfig}>Save configuration</button>
        </div>
      </Modal>

      <Modal open={!!credOpen} onClose={() => setCredOpen(null)} title={`Add credential — ${credOpen?.name}`}>
        <div className="space-y-3">
          <p className="text-xs text-slate-500">Stored Fernet-encrypted. The value is never returned by the API or written to logs.</p>
          <Field label="Label"><input className="input" value={cred.label} onChange={(e) => setCred({ ...cred, label: e.target.value })} placeholder="e.g. api_key" /></Field>
          <Field label="Secret value"><input className="input" type="password" value={cred.value} onChange={(e) => setCred({ ...cred, value: e.target.value })} /></Field>
          {msg && <p className="text-xs text-rose-600">{msg}</p>}
          <button className="btn-primary w-full" onClick={saveCred} disabled={!cred.label || !cred.value}>Store encrypted</button>
        </div>
      </Modal>
    </div>
  );
}
