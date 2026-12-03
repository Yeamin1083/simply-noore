"use client";

import React, { useState, Suspense } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  LayoutDashboard,
  ShoppingBag,
  Package,
  Layers,
  Palette,
  Truck,
  Settings,
  Shield,
  ExternalLink,
  Search,
  Menu,
  X,
  Sun,
  Moon,
  ChevronRight,
  Bell,
  Sparkles,
  BookOpen,
  Tag,
  Megaphone,
  LogOut,
} from "lucide-react";
import { useStore } from "@/lib/store";
import { assetPath } from "@/lib/utils";
import { AdminAuthGate, useAdminAuth, useAdminOrders } from "@/components/admin/AdminAuth";

type NavItem = { label: string; href: string; icon: any; badge?: string };
type NavSection = { group: string; items: NavItem[] };

function AdminNav({ sections, onNavigate }: { sections: NavSection[]; onNavigate: () => void }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const currentTab = searchParams.get("tab") || "overview";
  const onAdmin = pathname === "/admin" || pathname === "/admin/" || !!pathname?.endsWith("/admin/") || !!pathname?.endsWith("/admin");

  return (
    <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5" aria-label="Admin">
      {sections.map((sec) => (
        <div key={sec.group}>
          <p className="px-3 mb-1 text-[11px] font-medium text-muted">{sec.group}</p>
          <ul className="space-y-0.5">
            {sec.items.map((item) => {
              const Icon = item.icon;
              const tab = item.href.includes("?tab=") ? item.href.split("?tab=")[1] : "overview";
              const isActive = onAdmin && currentTab === tab;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={isActive ? "page" : undefined}
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-colors ${
                      isActive
                        ? "bg-surface-2 text-text font-semibold shadow-[inset_3px_0_0_var(--accent-ink)]"
                        : "text-muted hover:text-text hover:bg-surface-2/60"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                      <span>{item.label}</span>
                    </span>
                    {item.badge && (
                      <span className="min-w-[22px] text-center text-[11px] px-1.5 py-0.5 rounded-full bg-accent/25 text-accent-ink font-semibold">
                        {item.badge}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <AdminAuthGate>
      <AdminShell>{children}</AdminShell>
    </AdminAuthGate>
  );
}

function AdminShell({ children }: { children: React.ReactNode }) {
  const { theme, toggleTheme, products, popups } = useStore();
  const { orders } = useAdminOrders();
  const { profile, signOut, mode } = useAdminAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Orders that need someone to act: new, or a payment to check
  const openOrders = orders.filter(
    (o) => o.status === "pending" || o.paymentStatus === "awaiting_verification" || o.paymentStatus === "rejected"
  ).length;
  const livePopups = popups.filter((p) => p.active).length;

  const sections: NavSection[] = [
    {
      group: "Overview",
      items: [{ label: "Dashboard", href: "/admin", icon: LayoutDashboard }],
    },
    {
      group: "Catalogue",
      items: [
        { label: "Products", href: "/admin?tab=products", icon: Package, badge: String(products.length) },
        { label: "Blog & stories", href: "/admin?tab=journal", icon: BookOpen },
      ],
    },
    {
      group: "Sales",
      items: [
        { label: "Orders", href: "/admin?tab=orders", icon: ShoppingBag, badge: openOrders ? String(openOrders) : undefined },
        { label: "Coupons", href: "/admin?tab=coupons", icon: Tag },
      ],
    },
    {
      group: "Marketing",
      items: [{ label: "Pop-ups", href: "/admin?tab=popups", icon: Megaphone, badge: livePopups ? String(livePopups) : undefined }],
    },
    {
      group: "Website",
      items: [
        { label: "Colours & theme", href: "/admin?tab=scene", icon: Palette },
        { label: "Store settings", href: "/admin?tab=settings", icon: Settings },
      ],
    },
  ];

  const wordmark = assetPath(theme === "dark" ? "/logo/wordmark-light.png" : "/logo/wordmark-dark.png");

  return (
    <div className="admin-ui min-h-screen bg-bg text-text flex flex-col md:flex-row antialiased">
      {/* Mobile header */}
      <header className="md:hidden flex items-center justify-between gap-2 px-4 h-14 bg-surface border-b border-border sticky top-0 z-50">
        <div className="flex items-center gap-2 min-w-0">
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="p-2 -ml-2 rounded-lg hover:bg-surface-2 text-text"
            aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <Link href="/admin" className="flex items-center gap-2 min-w-0" aria-label="Admin dashboard">
            <img src={wordmark} alt="Simply Nooré" width={880} height={192} className="h-5 w-auto" />
            <span className="text-xs text-muted">Admin</span>
          </Link>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={toggleTheme}
            className="p-2 rounded-lg hover:bg-surface-2 text-text"
            aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
          >
            {theme === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
          </button>
          <Link href="/" className="adm-btn adm-btn-secondary !min-h-[34px] !px-3 !text-xs">
            View store
          </Link>
        </div>
      </header>

      {/* Sidebar (drawer on phones) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-[272px] max-w-[85vw] bg-surface border-r border-border flex flex-col transition-transform duration-300 ease-in-out md:sticky md:top-0 md:h-screen md:z-auto md:w-64 md:translate-x-0 ${
          mobileMenuOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full"
        }`}
        aria-label="Admin navigation"
      >
        <div className="px-6 h-16 flex items-center justify-between border-b border-border">
          <Link href="/admin" className="flex items-center gap-2" aria-label="Admin dashboard">
            <img src={wordmark} alt="Simply Nooré" width={880} height={192} className="h-6 w-auto" />
          </Link>
          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-surface-2 text-muted">Admin</span>
        </div>

        <Suspense fallback={<div className="flex-1" />}>
          <AdminNav sections={sections} onNavigate={() => setMobileMenuOpen(false)} />
        </Suspense>

        <div className="p-3 border-t border-border space-y-1">
          <div className="px-3 py-2">
            <p className="text-sm text-text truncate">{profile.displayName || profile.email}</p>
            <p className="text-xs text-muted capitalize">{mode === "local" ? "Demo mode" : profile.role}</p>
          </div>
          <Link
            href="/"
            className="flex items-center justify-between px-3 py-2 rounded-lg text-sm text-muted hover:text-text hover:bg-surface-2/60 transition-colors"
          >
            <span>View store</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
          <button
            onClick={toggleTheme}
            className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm text-muted hover:text-text hover:bg-surface-2/60 transition-colors"
          >
            <span>{theme === "light" ? "Dark mode" : "Light mode"}</span>
            {theme === "light" ? <Moon className="h-3.5 w-3.5" aria-hidden="true" /> : <Sun className="h-3.5 w-3.5" aria-hidden="true" />}
          </button>
          {mode === "online" && (
            <button
              onClick={signOut}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm text-muted hover:text-text hover:bg-surface-2/60 transition-colors"
            >
              <span>Sign out</span>
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </aside>

      {/* Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {mode === "local" && (
          <p role="note" className="mx-4 md:mx-8 mt-4 p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-sm text-amber-700">
            Demo mode: the online database isn't connected, so orders are saved in this browser only.
          </p>
        )}
        <main className="flex-1 px-4 py-5 md:px-8 md:py-8">{children}</main>
      </div>

      {/* Backdrop for the phone drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 bg-[var(--overlay)] z-40 md:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}
    </div>
  );
}
