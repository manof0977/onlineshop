"use client";

import { useState } from "react";
import Link from "next/link";
import { Bell, ChevronDown, LogOut, Menu, KeyRound } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useFetch } from "@/lib/hooks";
import { post } from "@/lib/api";
import { ago } from "@/lib/format";
import { Badge, Modal, Field } from "./ui";

export default function Topbar() {
  const { user, logout } = useAuth();
  const { data: scanData } = useFetch<any>("/api/scans?page_size=1", 5000);
  const { data: notifData, reload } = useFetch<any>("/api/notifications", 30000);
  const [notifOpen, setNotifOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [pwForm, setPwForm] = useState({ current: "", next: "" });
  const [pwMsg, setPwMsg] = useState("");
  const latest = scanData?.items?.[0];
  const unread = (notifData?.items || []).filter((n: any) => !n.read);

  async function changePassword() {
    setPwMsg("");
    try {
      await post("/api/auth/change-password", { current_password: pwForm.current, new_password: pwForm.next });
      setPwMsg("Password changed.");
      setPwForm({ current: "", next: "" });
    } catch (e: any) { setPwMsg(e.message); }
  }

  return (
    <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur lg:px-6">
      <div className="flex items-center gap-3">
        <Link href="/" className="lg:hidden font-bold text-brand-700 text-sm">Import Intelligence</Link>
        {latest && (
          <Link href="/activity" className="hidden sm:flex items-center gap-2 text-xs text-slate-500 hover:text-slate-700">
            <span>Latest scan:</span>
            <Badge tone={latest.status}>{latest.status}</Badge>
            <span className="text-slate-400">{ago(latest.created_at)}</span>
          </Link>
        )}
      </div>
      <div className="flex items-center gap-2">
        <button className="relative rounded-lg p-2 text-slate-500 hover:bg-slate-100" onClick={() => setNotifOpen(true)}>
          <Bell className="h-4.5 w-4.5 h-[18px] w-[18px]" />
          {unread.length > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white">
              {unread.length}
            </span>
          )}
        </button>
        <div className="relative">
          <button className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-100" onClick={() => setMenuOpen(!menuOpen)}>
            <div className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-600 text-xs font-bold text-white">
              {(user?.full_name || user?.email || "?").slice(0, 1).toUpperCase()}
            </div>
            <div className="hidden text-left sm:block">
              <div className="text-xs font-semibold text-slate-700">{user?.full_name || user?.email}</div>
              <div className="text-[10px] uppercase text-slate-400">{user?.role}</div>
            </div>
            <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
          </button>
          {menuOpen && (
            <div className="absolute right-0 mt-1 w-48 card py-1 text-sm">
              <button className="flex w-full items-center gap-2 px-3 py-2 hover:bg-slate-50 text-slate-700"
                onClick={() => { setPwOpen(true); setMenuOpen(false); }}>
                <KeyRound className="h-4 w-4" /> Change password
              </button>
              <button className="flex w-full items-center gap-2 px-3 py-2 hover:bg-slate-50 text-rose-600" onClick={logout}>
                <LogOut className="h-4 w-4" /> Sign out
              </button>
            </div>
          )}
        </div>
      </div>

      <Modal open={notifOpen} onClose={() => setNotifOpen(false)} title="Notifications">
        <div className="max-h-96 space-y-2 overflow-y-auto">
          {(notifData?.items || []).length === 0 && <p className="text-sm text-slate-400">No notifications yet.</p>}
          {(notifData?.items || []).map((n: any) => (
            <div key={n.id} className={`rounded-lg border px-3 py-2 ${n.read ? "border-slate-100 bg-white" : "border-brand-100 bg-brand-50"}`}>
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-medium text-slate-700">{n.title}</div>
                {!n.read && (
                  <button className="text-[11px] text-brand-600 hover:underline"
                    onClick={async () => { await post(`/api/notifications/${n.id}/read`); reload(); }}>
                    Mark read
                  </button>
                )}
              </div>
              <div className="text-xs text-slate-500">{n.body}</div>
              <div className="mt-0.5 text-[10px] text-slate-400">{ago(n.created_at)}</div>
            </div>
          ))}
        </div>
      </Modal>

      <Modal open={pwOpen} onClose={() => setPwOpen(false)} title="Change password">
        <div className="space-y-3">
          <Field label="Current password">
            <input type="password" className="input" value={pwForm.current} onChange={(e) => setPwForm({ ...pwForm, current: e.target.value })} />
          </Field>
          <Field label="New password (min 8 chars)">
            <input type="password" className="input" value={pwForm.next} onChange={(e) => setPwForm({ ...pwForm, next: e.target.value })} />
          </Field>
          {pwMsg && <p className="text-xs text-slate-600">{pwMsg}</p>}
          <button className="btn-primary w-full" onClick={changePassword}>Update password</button>
        </div>
      </Modal>
    </header>
  );
}
