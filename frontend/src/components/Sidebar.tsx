"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard, Radar, Activity, Trophy, Store, TrendingUp, Factory, GitCompareArrows,
  Calculator, Wallet, History, FileText, Plug, Settings, Ship,
} from "lucide-react";

const NAV = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/scan", label: "Scan Now", icon: Radar },
  { href: "/activity", label: "Live Research Activity", icon: Activity },
  { href: "/opportunities", label: "Product Opportunities", icon: Trophy },
  { href: "/nepal", label: "Nepal Market Research", icon: Store },
  { href: "/trends", label: "Google Trends", icon: TrendingUp },
  { href: "/suppliers", label: "China Suppliers", icon: Factory },
  { href: "/matching", label: "Product Matching", icon: GitCompareArrows },
  { href: "/calculator", label: "Profit Calculator", icon: Calculator },
  { href: "/budget", label: "Budget Planner", icon: Wallet },
  { href: "/history", label: "Price History", icon: History },
  { href: "/reports", label: "Reports", icon: FileText },
  { href: "/sources", label: "Source Management", icon: Plug },
  { href: "/settings", label: "Settings", icon: Settings },
];

export default function Sidebar() {
  const pathname = usePathname();
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col bg-slate-900 lg:flex">
      <div className="flex items-center gap-2.5 px-5 py-5">
        <div className="rounded-lg bg-brand-600 p-1.5 text-white"><Ship className="h-5 w-5" /></div>
        <div>
          <div className="text-sm font-bold text-white leading-tight">Import Intelligence</div>
          <div className="text-[10px] font-medium uppercase tracking-widest text-slate-400">China → Nepal</div>
        </div>
      </div>
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-4">
        {NAV.map((item) => {
          const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
          const Icon = item.icon;
          return (
            <Link key={item.href} href={item.href}
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors ${
                active ? "bg-brand-600/90 text-white" : "text-slate-300 hover:bg-slate-800 hover:text-white"}`}>
              <Icon className="h-4 w-4 shrink-0" />
              {item.label}
            </Link>
          );
        })}
      </nav>
      <div className="border-t border-slate-800 px-5 py-3 text-[10px] text-slate-500">
        Evidence-based research · No fabricated data
      </div>
    </aside>
  );
}
