"use client";

import { useRef, useState } from "react";
import { Upload, FileDown } from "lucide-react";
import { api, download } from "@/lib/api";
import { Field } from "./ui";

export default function CsvImport({ importType, onImported, title }: { importType: string; onImported?: () => void; title?: string }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [isDemo, setIsDemo] = useState(false);
  const [sourceName, setSourceName] = useState("");
  const [preview, setPreview] = useState<any>(null);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function send(commit: boolean) {
    if (!file) { setError("Choose a CSV file first."); return; }
    setBusy(true); setError(""); setResult(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("import_type", importType);
      fd.append("commit", String(commit));
      fd.append("is_demo", String(isDemo));
      fd.append("source_name", sourceName || file.name);
      const res = await api("/api/import/csv", { method: "POST", body: fd });
      if (commit) { setResult(res); setPreview(null); onImported?.(); }
      else setPreview(res);
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-3">
      {title && <div className="text-sm font-semibold text-slate-700">{title}</div>}
      <div className="flex flex-wrap items-end gap-3">
        <Field label="CSV file">
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="input max-w-64"
            onChange={(e) => { setFile(e.target.files?.[0] || null); setPreview(null); setResult(null); }} />
        </Field>
        <Field label="Source name / reference" hint="e.g. 'Daraz manual export 2026-11-30' or supplier file name">
          <input className="input max-w-64" value={sourceName} onChange={(e) => setSourceName(e.target.value)} placeholder={file?.name || "source reference"} />
        </Field>
        <label className="flex items-center gap-1.5 pb-2 text-xs text-slate-600">
          <input type="checkbox" checked={isDemo} onChange={(e) => setIsDemo(e.target.checked)} />
          Mark as synthetic/demo data
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn-secondary" disabled={busy || !file} onClick={() => send(false)}>Preview & validate</button>
        <button className="btn-primary" disabled={busy || !file || (preview && !preview.valid)} onClick={() => send(true)}>
          <Upload className="h-4 w-4" /> Import
        </button>
        <button className="btn-ghost" onClick={() => download(`/api/import/templates/${importType}`, `${importType}-template.csv`)}>
          <FileDown className="h-4 w-4" /> Template
        </button>
      </div>
      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
      {preview && (
        <div className={`rounded-lg border px-3 py-2 text-xs ${preview.valid ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-700"}`}>
          {preview.row_count} rows · {preview.valid ? "validation passed" : `${preview.errors.length} errors`}
          {preview.errors?.slice(0, 5).map((e: string, i: number) => <div key={i}>• {e}</div>)}
          {preview.preview?.length > 0 && (
            <pre className="mt-2 max-h-40 overflow-auto rounded bg-white/70 p-2 font-mono text-[10px] text-slate-600">
              {JSON.stringify(preview.preview.slice(0, 3), null, 1)}
            </pre>
          )}
        </div>
      )}
      {result && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          Imported {result.imported} rows ({result.created} created, {result.updated} updated).
          {result.errors?.length > 0 && <div className="text-amber-700">{result.errors.length} row errors: {result.errors.slice(0, 3).join("; ")}</div>}
        </div>
      )}
    </div>
  );
}
