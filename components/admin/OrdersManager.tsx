"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Search, RefreshCw, Plus, X, Loader2, Printer, Copy, Check, AlertTriangle, Phone, MapPin, Truck,
  CreditCard, StickyNote, Archive, Pencil, ArrowRight, Clock,
} from "lucide-react";
import { formatBDT } from "@/lib/utils";
import { useStore } from "@/lib/store";
import {
  getOrder, storageReport, setOrderStatus, setPaymentStatus, updateOrderDetails, addOrderNote, archiveOrder, createStaffOrder,
  allowedNextStatus, allowedNextPayment, roleAtLeast, newIdempotencyKey, isValidBdPhone, OrdersError,
  STATUS_LABEL, STATUS_ACTION, PAYMENT_LABEL, METHOD_LABEL, SOURCE_LABEL,
  type Order, type FulfilmentStatus, type PaymentStatus, type PaymentMethod, type StorageReport,
} from "@/lib/orders";
import { useAdminAuth, useAdminOrders } from "./AdminAuth";

// ─── Shared bits ────────────────────────────────────────────────────────────
const STATUS_TONE: Record<FulfilmentStatus, string> = {
  pending: "bg-amber-500/15 text-amber-700",
  confirmed: "bg-indigo-500/15 text-indigo-700",
  packed: "bg-blue-500/15 text-blue-700",
  shipped: "bg-blue-500/15 text-blue-700",
  delivered: "bg-emerald-500/15 text-emerald-700",
  cancelled: "bg-red-500/10 text-red-700",
  returned: "bg-red-500/10 text-red-700",
};
const PAYMENT_TONE: Record<PaymentStatus, string> = {
  unpaid: "bg-surface-2 text-muted",
  awaiting_verification: "bg-amber-500/15 text-amber-700",
  verified: "bg-emerald-500/15 text-emerald-700",
  rejected: "bg-red-500/10 text-red-700",
  refunded: "bg-surface-2 text-muted",
};

const timeAgo = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};
const fullDate = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";

export function StatusBadge({ status }: { status: FulfilmentStatus }) {
  return <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${STATUS_TONE[status]}`}>{STATUS_LABEL[status]}</span>;
}
export function PaymentBadge({ order }: { order: Pick<Order, "paymentStatus" | "paymentMethod"> }) {
  const label = order.paymentStatus === "unpaid" ? "COD" : order.paymentStatus === "verified" ? `Paid · ${METHOD_LABEL[order.paymentMethod]}` : PAYMENT_LABEL[order.paymentStatus];
  return <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${PAYMENT_TONE[order.paymentStatus]}`}>{label}</span>;
}

const needsAction = (o: Order) => o.status === "pending" || o.paymentStatus === "awaiting_verification" || o.paymentStatus === "rejected";

const FILTERS: { id: string; label: string; test: (o: Order) => boolean }[] = [
  { id: "action", label: "Needs action", test: needsAction },
  { id: "pack", label: "To pack", test: (o) => o.status === "confirmed" },
  { id: "ship", label: "To ship", test: (o) => o.status === "packed" },
  { id: "transit", label: "On the way", test: (o) => o.status === "shipped" },
  { id: "delivered", label: "Delivered", test: (o) => o.status === "delivered" },
  { id: "closed", label: "Cancelled & returned", test: (o) => o.status === "cancelled" || o.status === "returned" },
  { id: "all", label: "All", test: () => true },
];

// ─── Dashboard summary ──────────────────────────────────────────────────────
export function OrdersOverview({ productCount, lowStockCount }: { productCount: number; lowStockCount: number }) {
  const { orders, loading, error } = useAdminOrders();
  const router = useRouter();
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const live = orders.filter((o) => o.status !== "cancelled" && o.status !== "returned");
  const monthSales = live.filter((o) => new Date(o.createdAt).getTime() >= monthStart).reduce((s, o) => s + o.total, 0);
  const open = orders.filter((o) => ["pending", "confirmed", "packed", "shipped"].includes(o.status)).length;
  const toCheck = orders.filter((o) => o.paymentStatus === "awaiting_verification").length;
  const toShip = orders.filter((o) => o.status === "packed").length;
  const open_ = (id?: string) => router.push(id ? `/admin?tab=orders&order=${encodeURIComponent(id)}` : "/admin?tab=orders");

  const cards = [
    { label: "Sales this month", value: formatBDT(monthSales), note: `${live.length} active orders in total` },
    { label: "Open orders", value: String(open), note: `${toShip} packed and ready to ship` },
    { label: "Payments to check", value: String(toCheck), note: "bKash / Nagad TrxIDs", warn: toCheck > 0 },
    { label: "Products", value: String(productCount), note: lowStockCount ? `${lowStockCount} low in stock` : "Stock looks fine", warn: lowStockCount > 0 },
  ];

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="adm-error">{error}</p>}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map((c) => (
          <div key={c.label} className="p-5 rounded-2xl bg-surface border border-border">
            <p className="text-xs font-medium text-muted">{c.label}</p>
            <p className="font-serif text-2xl md:text-3xl font-semibold text-text mt-1">{loading ? "…" : c.value}</p>
            <p className={`text-xs mt-1 ${c.warn ? "text-amber-700 font-medium" : "text-muted"}`}>{c.note}</p>
          </div>
        ))}
      </div>

      {toCheck > 0 && (
        <button
          type="button"
          onClick={() => open_()}
          className="w-full flex items-center justify-between gap-3 p-4 rounded-xl border border-amber-500/30 bg-amber-500/10 text-left"
        >
          <span className="flex items-center gap-2 text-sm text-amber-700">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {toCheck} {toCheck === 1 ? "order is" : "orders are"} waiting for a bKash/Nagad payment check before confirming.
          </span>
          <ArrowRight className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
        </button>
      )}

      <StorageCard />

      <div className="p-6 rounded-2xl bg-surface border border-border space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-serif text-xl font-medium text-text">Recent orders</h2>
          <button type="button" onClick={() => open_()} className="adm-btn adm-btn-secondary">
            All orders <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        {orders.length === 0 ? (
          <p className="text-sm text-muted py-6 text-center">{loading ? "Loading orders…" : "No orders yet."}</p>
        ) : (
          <ul className="divide-y divide-border">
            {orders.slice(0, 6).map((o) => (
              <li key={o.id}>
                <button type="button" onClick={() => open_(o.id)} className="w-full grid grid-cols-[1fr_auto] sm:grid-cols-[150px_1fr_auto_auto] gap-x-4 gap-y-1 items-center py-3 text-left hover:bg-surface-2/50 rounded-lg px-2 -mx-2">
                  <span className="font-mono text-sm text-text">{o.id}</span>
                  <span className="text-sm text-muted sm:order-none order-3 col-span-2 sm:col-span-1 truncate">{o.customerName} · {o.district} · {timeAgo(o.createdAt)}</span>
                  <span className="text-sm font-semibold text-text text-right">{formatBDT(o.total)}</span>
                  <span className="hidden sm:flex gap-1.5 justify-end"><StatusBadge status={o.status} /><PaymentBadge order={o} /></span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// Database usage on the free plan (owners and managers, online only)
function StorageCard() {
  const { profile, mode } = useAdminAuth();
  const [r, setR] = useState<StorageReport | null>(null);
  useEffect(() => {
    if (mode !== "online" || !roleAtLeast(profile.role, "manager")) return;
    storageReport().then(setR).catch(() => setR(null));
  }, [mode, profile.role]);
  if (!r) return null;
  const mb = (b: number) => `${(b / 1024 / 1024).toFixed(b < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  const pct = Math.min(100, (r.databaseBytes / r.limitBytes) * 100);
  const tone = pct > 80 ? "bg-red-600" : pct > 60 ? "bg-amber-500" : "bg-emerald-600";
  return (
    <div className="p-5 rounded-2xl bg-surface border border-border space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-medium text-text">Database storage (free plan)</p>
        <p className="text-sm text-muted">{mb(r.databaseBytes)} of {mb(r.limitBytes)} · {r.orders} orders</p>
      </div>
      <div className="h-2 rounded-full bg-surface-2 overflow-hidden" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label="Database storage used">
        <div className={`h-full ${tone}`} style={{ width: `${Math.max(pct, 1)}%` }} />
      </div>
      <p className="text-xs text-muted">
        Automatic clean-up {r.lastRetentionRun ? `last ran ${timeAgo(r.lastRetentionRun)}` : "runs daily"}: full change history kept {r.policy.auditSnapshotDays} days,
        archived orders removed after {Math.round(r.policy.archivedOrderPurgeDays / 365)} year, customer addresses removed from finished orders after {Math.round(r.policy.personalDataDays / 365)} years.
      </p>
    </div>
  );
}

// ─── Orders page ────────────────────────────────────────────────────────────
export function OrdersManager() {
  const { orders, loading, error, refresh, lastLoaded } = useAdminOrders();
  const [filter, setFilter] = useState("action");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Deep link: /admin?tab=orders&order=SN-…
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("order");
    if (id) {
      setOpenId(id);
      setFilter("all");
    }
  }, []);

  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.id, orders.filter(f.test).length])), [orders]);
  const visible = useMemo(() => {
    const f = FILTERS.find((x) => x.id === filter) ?? FILTERS[0];
    const q = query.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    return orders.filter(f.test).filter((o) =>
      !q ||
      o.id.toLowerCase().includes(q) ||
      o.customerName.toLowerCase().includes(q) ||
      (digits.length >= 3 && o.phone.includes(digits)) ||
      (o.paymentReference ?? "").toLowerCase().includes(q) ||
      (o.trackingNumber ?? "").toLowerCase().includes(q)
    );
  }, [orders, filter, query]);

  const doRefresh = async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  };

  return (
    <div className="p-6 rounded-2xl bg-surface border border-border space-y-5">
      <div className="adm-section-head adm-section-head--end">
        <div className="adm-actions">
          <button type="button" className="adm-btn adm-btn-primary" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" /> New phone order
          </button>
          <button type="button" className="adm-btn adm-btn-secondary" onClick={doRefresh} disabled={refreshing}>
            <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" /> Refresh
          </button>
        </div>
      </div>

      <div className="flex flex-col lg:flex-row gap-3 lg:items-center">
        <div className="relative lg:w-80 shrink-0">
          <Search className="h-4 w-4 absolute left-3 text-muted" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Order number, name, phone, TrxID…"
            aria-label="Search orders"
          />
        </div>
        <div className="adm-chips items-center text-xs min-w-0" role="tablist" aria-label="Filter orders">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={`px-3 py-1.5 rounded-full border text-[13px] font-medium transition-colors ${
                filter === f.id ? "bg-text text-bg border-text" : "bg-surface text-text border-border hover:bg-surface-2"
              }`}
            >
              {f.label}
              <span className="ml-1.5 opacity-70">{counts[f.id] ?? 0}</span>
            </button>
          ))}
        </div>
      </div>

      {error && <p role="alert" className="adm-error">{error}</p>}

      {loading ? (
        <p className="py-12 text-center text-muted flex items-center justify-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading orders…
        </p>
      ) : visible.length === 0 ? (
        <div className="py-12 text-center border border-dashed border-border rounded-xl">
          <p className="text-text font-medium">{query ? "No orders match your search" : filter === "action" ? "Nothing needs your attention" : "No orders here"}</p>
          <p className="text-sm text-muted mt-1">{query ? "Try the order number or the last digits of the phone number." : "New orders appear here automatically."}</p>
        </div>
      ) : (
        <div className="border border-border rounded-xl overflow-hidden">
          <div className="hidden md:grid grid-cols-[150px_minmax(0,1fr)_110px_auto] gap-4 px-4 py-2.5 bg-surface-2/50 text-xs font-medium text-muted">
            <span>Order</span><span>Customer</span><span className="text-right">Total</span><span className="text-right w-[220px]">Status</span>
          </div>
          <ul className="divide-y divide-border">
            {visible.map((o) => (
              <li key={o.id}>
                <button
                  type="button"
                  onClick={() => setOpenId(o.id)}
                  className="w-full text-left px-4 py-3 grid grid-cols-[1fr_auto] md:grid-cols-[150px_minmax(0,1fr)_110px_auto] gap-x-4 gap-y-1.5 items-center hover:bg-surface-2/50 focus-visible:bg-surface-2/50"
                >
                  <span>
                    <span className="font-mono text-sm text-text block">{o.id}</span>
                    <span className="text-xs text-muted">{timeAgo(o.createdAt)}{o.source !== "website" ? ` · ${SOURCE_LABEL[o.source]}` : ""}</span>
                  </span>
                  <span className="text-sm font-semibold text-text text-right md:hidden">{formatBDT(o.total)}</span>
                  <span className="min-w-0 col-span-2 md:col-span-1">
                    <span className="text-sm text-text block truncate">{o.customerName}</span>
                    <span className="text-xs text-muted block truncate">{o.phone} · {o.district} · {o.items.reduce((n, i) => n + i.quantity, 0)} item(s)</span>
                  </span>
                  <span className="hidden md:block text-sm font-semibold text-text text-right">{formatBDT(o.total)}</span>
                  <span className="flex gap-1.5 md:justify-end col-span-2 md:col-span-1 md:w-[220px]">
                    <StatusBadge status={o.status} />
                    <PaymentBadge order={o} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {lastLoaded && <p className="text-xs text-muted">Updated {lastLoaded.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit" })} · refreshes every 30 seconds</p>}

      {openId && <OrderDrawer id={openId} onClose={() => setOpenId(null)} onChanged={refresh} />}
      {creating && (
        <NewOrderDrawer
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            refresh();
            setOpenId(id);
          }}
        />
      )}
    </div>
  );
}

// ─── Drawer shell ───────────────────────────────────────────────────────────
function Drawer({ title, onClose, children, footer }: { title: React.ReactNode; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    document.documentElement.classList.add("lock");
    return () => {
      window.removeEventListener("keydown", onKey);
      document.documentElement.classList.remove("lock");
    };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[60] flex justify-end" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-[var(--overlay)]" onClick={onClose} aria-hidden="true" />
      <div className="admin-ui relative w-full sm:max-w-xl h-full bg-bg text-text border-l border-border shadow-2xl flex flex-col">
        <div className="flex items-center justify-between gap-3 px-5 h-16 border-b border-border bg-surface shrink-0">
          <div className="min-w-0">{title}</div>
          <button type="button" onClick={onClose} className="adm-icon-btn" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">{children}</div>
        {footer && <div className="border-t border-border bg-surface px-5 py-3 shrink-0">{footer}</div>}
      </div>
    </div>
  );
}

function Section({ title, icon: Icon, children, action }: { title: string; icon: any; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-text flex items-center gap-2">
          <Icon className="h-4 w-4 text-muted" aria-hidden="true" /> {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}

// ─── Order detail ───────────────────────────────────────────────────────────
function OrderDrawer({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => Promise<void> | void }) {
  const { profile } = useAdminAuth();
  const [order, setOrder] = useState<Order | null>(null);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState<FulfilmentStatus | PaymentStatus | "archive" | null>(null);
  const [reason, setReason] = useState("");
  const [courier, setCourier] = useState("Steadfast");
  const [tracking, setTracking] = useState("");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ customerName: "", phone: "", district: "", address: "" });
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const o = await getOrder(id);
      if (!o) setLoadError(`Order ${id} wasn't found. It may have been archived.`);
      setOrder(o);
      if (o) {
        setCourier(o.courier || "Steadfast");
        setTracking(o.trackingNumber || "");
        setDraft({ customerName: o.customerName, phone: o.phone, district: o.district, address: o.address });
      }
    } catch (err) {
      setLoadError(err instanceof OrdersError ? err.message : "Couldn't load this order.");
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (label: string, fn: () => Promise<void>, success: string) => {
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await fn();
      setNotice(success);
      setPending(null);
      setReason("");
      setEditing(false);
      await load();
      await onChanged();
    } catch (err) {
      const e = err instanceof OrdersError ? err : new OrdersError("Something went wrong. Please try again.");
      setError(e.message);
      if (e.conflict) await load(); // show the latest so the next try works
    } finally {
      setBusy("");
    }
  };

  if (!order) {
    return (
      <Drawer title={<span className="font-mono text-sm">{id}</span>} onClose={onClose}>
        {loadError ? <p role="alert" className="adm-error">{loadError}</p> : (
          <p className="text-muted flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading…</p>
        )}
      </Drawer>
    );
  }

  const nextStatuses = allowedNextStatus(order.status).filter((s) => s !== "returned" || roleAtLeast(profile.role, "manager"));
  const nextPayments = allowedNextPayment(order.paymentStatus).filter(
    (p) => (p !== "refunded" || roleAtLeast(profile.role, "manager")) && !(order.paymentMethod === "cod" && p === "awaiting_verification")
  );
  const blockedByPayment = order.status === "pending" && ["awaiting_verification", "rejected"].includes(order.paymentStatus);
  const needsReason = (s: string) => ["cancelled", "returned", "rejected", "refunded", "archive"].includes(s);

  const confirmPending = () => {
    if (!pending) return;
    if (pending === "archive") return run("archive", () => archiveOrder(order, reason), "Order archived.").then(onClose);
    if (["verified", "rejected", "refunded", "awaiting_verification"].includes(pending)) {
      return run(pending, () => setPaymentStatus(order, pending as PaymentStatus, reason || undefined), "Payment updated.");
    }
    return run(pending, () => setOrderStatus(order, pending as FulfilmentStatus, { reason, courier, trackingNumber: tracking }), `Order marked ${STATUS_LABEL[pending as FulfilmentStatus].toLowerCase()}.`);
  };

  const pendingLabel =
    pending === "archive" ? "Archive order"
    : pending && pending in STATUS_ACTION ? STATUS_ACTION[pending as FulfilmentStatus]
    : pending === "verified" ? (order.paymentMethod === "cod" ? "Mark cash received" : "Confirm payment")
    : pending === "rejected" ? "Payment not found"
    : pending === "refunded" ? "Mark refunded"
    : pending === "awaiting_verification" ? "Check payment again" : "";

  return (
    <Drawer
      onClose={onClose}
      title={
        <div>
          <p className="font-mono text-sm font-semibold text-text truncate">{order.id}</p>
          <p className="text-xs text-muted">{fullDate(order.createdAt)} · {SOURCE_LABEL[order.source]}</p>
        </div>
      }
      footer={
        <div className="flex items-center justify-between gap-2">
          <button type="button" className="adm-btn adm-btn-secondary" onClick={() => printSlip(order)}>
            <Printer className="h-4 w-4" aria-hidden="true" /> Packing slip
          </button>
          {roleAtLeast(profile.role, "manager") && (
            <button type="button" className="adm-btn adm-btn-danger" onClick={() => { setPending("archive"); setReason(""); }}>
              <Archive className="h-4 w-4" aria-hidden="true" /> Archive
            </button>
          )}
        </div>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={order.status} />
        <PaymentBadge order={order} />
        <span className="text-sm font-semibold text-text ml-auto">{formatBDT(order.total)}</span>
      </div>

      {error && <p role="alert" className="p-3 rounded-xl border border-red-500/30 bg-red-500/10 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-sm text-emerald-700">{notice}</p>}

      {/* Next step */}
      <Section title="Next step" icon={ArrowRight}>
        {blockedByPayment && (
          <p className="text-sm text-amber-700">Check the {METHOD_LABEL[order.paymentMethod]} payment below before confirming this order.</p>
        )}
        {nextStatuses.length === 0 ? (
          <p className="text-sm text-muted">This order is {STATUS_LABEL[order.status].toLowerCase()}. No further steps.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {nextStatuses.map((s) => (
              <button
                key={s}
                type="button"
                disabled={!!busy || (s === "confirmed" && blockedByPayment)}
                onClick={() => { setPending(s); setReason(""); setError(""); }}
                className={`adm-btn ${s === "cancelled" || s === "returned" ? "adm-btn-danger" : pending === s ? "adm-btn-primary" : nextStatuses[0] === s ? "adm-btn-primary" : "adm-btn-secondary"} disabled:opacity-50`}
              >
                {STATUS_ACTION[s]}
              </button>
            ))}
          </div>
        )}
      </Section>

      {/* Confirm panel for the chosen action */}
      {pending && (
        <div role="group" aria-label={`Confirm: ${pendingLabel}`} className="p-4 rounded-xl border border-border bg-surface space-y-3">
          <p className="text-sm font-semibold text-text">{pendingLabel}</p>
          {pending === "shipped" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="ship-courier">Courier</label>
                <input id="ship-courier" list="couriers" value={courier} onChange={(e) => setCourier(e.target.value)} />
                <datalist id="couriers"><option value="Steadfast" /><option value="Pathao" /><option value="RedX" /><option value="Sundarban" /><option value="Own delivery" /></datalist>
              </div>
              <div>
                <label htmlFor="ship-tracking">Tracking number (optional)</label>
                <input id="ship-tracking" value={tracking} onChange={(e) => setTracking(e.target.value)} placeholder="e.g. ST-8829104" />
              </div>
            </div>
          )}
          {needsReason(pending) && (
            <div>
              <label htmlFor="action-reason">{pending === "archive" ? "Reason for archiving" : pending === "rejected" || pending === "refunded" ? "Note (shown in the history)" : "Reason (the customer sees this)"}</label>
              <textarea id="action-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
          )}
          {pending === "delivered" && order.paymentMethod === "cod" && order.paymentStatus === "unpaid" && (
            <p className="adm-help">This also records the cash as collected.</p>
          )}
          <div className="flex gap-2">
            <button type="button" className={`adm-btn ${needsReason(pending) ? "adm-btn-danger" : "adm-btn-primary"}`} disabled={!!busy} onClick={confirmPending}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} {pendingLabel}
            </button>
            <button type="button" className="adm-btn adm-btn-secondary" onClick={() => setPending(null)} disabled={!!busy}>Cancel</button>
          </div>
        </div>
      )}

      {/* Payment */}
      <Section title="Payment" icon={CreditCard}>
        <dl className="text-sm grid grid-cols-[120px_1fr] gap-y-1.5">
          <dt className="text-muted">Method</dt><dd className="text-text">{METHOD_LABEL[order.paymentMethod]}</dd>
          <dt className="text-muted">Status</dt><dd className="text-text">{PAYMENT_LABEL[order.paymentStatus]}{order.paymentVerifiedAt ? ` · ${fullDate(order.paymentVerifiedAt)}` : ""}</dd>
          {order.paymentReference && (
            <>
              <dt className="text-muted">TrxID</dt>
              <dd className="text-text font-mono flex items-center gap-2">
                {order.paymentReference}
                <button type="button" className="text-muted hover:text-text" aria-label="Copy TrxID" onClick={() => { navigator.clipboard?.writeText(order.paymentReference!); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </dd>
            </>
          )}
          {order.payerPhone && (<><dt className="text-muted">Paid from</dt><dd className="text-text font-mono">{order.payerPhone}</dd></>)}
          {order.paymentNote && (<><dt className="text-muted">Note</dt><dd className="text-text">{order.paymentNote}</dd></>)}
        </dl>
        {nextPayments.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {nextPayments.map((p) => (
              <button key={p} type="button" disabled={!!busy} onClick={() => { setPending(p); setReason(""); setError(""); }}
                className={`adm-btn ${p === "rejected" || p === "refunded" ? "adm-btn-danger" : p === "verified" ? "adm-btn-primary" : "adm-btn-secondary"}`}>
                {p === "verified" ? (order.paymentMethod === "cod" ? "Cash received" : "Confirm payment") : p === "rejected" ? "Payment not found" : p === "refunded" ? "Mark refunded" : "Check again"}
              </button>
            ))}
          </div>
        )}
      </Section>

      {/* Customer and delivery */}
      <Section
        title="Customer and delivery"
        icon={MapPin}
        action={!editing && !["delivered", "cancelled", "returned"].includes(order.status) && (
          <button type="button" className="text-sm text-muted hover:text-text inline-flex items-center gap-1" onClick={() => setEditing(true)}>
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Edit
          </button>
        )}
      >
        {editing ? (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!isValidBdPhone(draft.phone)) return setError("Enter a valid 11-digit Bangladesh mobile number.");
              const changes = Object.fromEntries(
                Object.entries(draft).filter(([k, v]) => (order as any)[k] !== v)
              );
              if (!Object.keys(changes).length) return setEditing(false);
              run("edit", () => updateOrderDetails(order, changes), "Details saved.");
            }}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><label htmlFor="e-name">Name</label><input id="e-name" value={draft.customerName} onChange={(e) => setDraft({ ...draft, customerName: e.target.value })} /></div>
              <div><label htmlFor="e-phone">Phone</label><input id="e-phone" inputMode="tel" value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} /></div>
            </div>
            <div><label htmlFor="e-district">District</label><input id="e-district" value={draft.district} onChange={(e) => setDraft({ ...draft, district: e.target.value })} /></div>
            <div><label htmlFor="e-address">Address</label><textarea id="e-address" rows={2} value={draft.address} onChange={(e) => setDraft({ ...draft, address: e.target.value })} /></div>
            <div className="flex gap-2">
              <button type="submit" className="adm-btn adm-btn-primary" disabled={!!busy}>{busy === "edit" && <Loader2 className="h-4 w-4 animate-spin" />} Save</button>
              <button type="button" className="adm-btn adm-btn-secondary" onClick={() => setEditing(false)}>Cancel</button>
            </div>
          </form>
        ) : (
          <div className="text-sm space-y-1">
            <p className="text-text font-medium">{order.customerName}</p>
            <p className="text-text flex items-center gap-2">
              <a href={`tel:${order.phone}`} className="font-mono hover:underline inline-flex items-center gap-1"><Phone className="h-3.5 w-3.5" aria-hidden="true" />{order.phone}</a>
              <a href={`https://wa.me/88${order.phone}`} target="_blank" rel="noopener noreferrer" className="text-xs text-muted hover:text-text underline">WhatsApp</a>
            </p>
            <p className="text-muted">{order.address}, {order.district}</p>
            {order.customerNote && <p className="text-muted italic">“{order.customerNote}”</p>}
            {(order.courier || order.trackingNumber) && (
              <p className="text-muted flex items-center gap-1.5 pt-1"><Truck className="h-3.5 w-3.5" aria-hidden="true" />{order.courier}{order.trackingNumber ? ` · ${order.trackingNumber}` : ""}</p>
            )}
            {order.cancelReason && <p className="text-red-700">Cancelled: {order.cancelReason}</p>}
          </div>
        )}
      </Section>

      {/* Items */}
      <Section title={`Items (${order.items.reduce((n, i) => n + i.quantity, 0)})`} icon={StickyNote}>
        <ul className="text-sm divide-y divide-border border border-border rounded-xl">
          {order.items.map((i) => (
            <li key={i.lineNo} className="flex justify-between gap-3 p-3">
              <span>
                <span className="text-text">{i.title}</span>
                <span className="block text-xs text-muted">{[i.colorName, i.size && `Size ${i.size}`].filter(Boolean).join(" · ")} · {formatBDT(i.unitPrice)} × {i.quantity}</span>
              </span>
              <span className="text-text whitespace-nowrap">{formatBDT(i.lineTotal)}</span>
            </li>
          ))}
        </ul>
        <dl className="text-sm space-y-1">
          <div className="flex justify-between text-muted"><dt>Subtotal</dt><dd>{formatBDT(order.subtotal)}</dd></div>
          {order.discount > 0 && <div className="flex justify-between text-muted"><dt>Discount{order.couponCode ? ` (${order.couponCode})` : ""}</dt><dd>−{formatBDT(order.discount)}</dd></div>}
          <div className="flex justify-between text-muted"><dt>Delivery</dt><dd>{order.deliveryCharge ? formatBDT(order.deliveryCharge) : "Free"}</dd></div>
          <div className="flex justify-between font-semibold text-text"><dt>Total</dt><dd>{formatBDT(order.total)}</dd></div>
        </dl>
      </Section>

      {/* Timeline */}
      <Section title="History" icon={Clock}>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (note.trim().length < 2) return;
            run("note", async () => { await addOrderNote(order.id, note); setNote(""); }, "Note added.");
          }}
        >
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add an internal note…" aria-label="Internal note" />
          <button type="submit" className="adm-btn adm-btn-secondary" disabled={!!busy || note.trim().length < 2}>Add</button>
        </form>
        <ol className="space-y-3 border-l border-border pl-4">
          {(order.events ?? []).slice().reverse().map((e) => (
            <li key={e.id} className="text-sm relative">
              <span className={`absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full ${e.customerVisible ? "bg-accent-ink" : "bg-border"}`} aria-hidden="true" />
              <p className="text-text">{e.message}</p>
              <p className="text-xs text-muted">
                {fullDate(e.at)}{e.actorEmail ? ` · ${e.actorEmail}` : e.kind === "placed" ? " · customer" : ""}{!e.customerVisible ? " · internal" : ""}
              </p>
            </li>
          ))}
        </ol>
      </Section>
    </Drawer>
  );
}

// ─── Packing slip ───────────────────────────────────────────────────────────
function printSlip(o: Order) {
  const w = window.open("", "_blank", "width=720,height=900");
  if (!w) return;
  const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
  const cod = o.paymentMethod === "cod" && o.paymentStatus !== "verified";
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Packing slip ${esc(o.id)}</title>
  <style>body{font:14px/1.5 system-ui,sans-serif;color:#111;margin:32px}h1{font-size:20px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin:16px 0}
  td,th{border-bottom:1px solid #ddd;padding:8px 4px;text-align:left}th{font-size:12px;color:#555}.r{text-align:right}.box{border:2px solid #111;padding:12px;margin-top:16px;font-size:16px}
  .muted{color:#555}</style></head><body>
  <h1>Simply Nooré · ${esc(o.id)}</h1><p class="muted">${esc(fullDate(o.createdAt))}</p>
  <p><strong>${esc(o.customerName)}</strong><br>${esc(o.phone)}<br>${esc(o.address)}, ${esc(o.district)}</p>
  <table><thead><tr><th>Item</th><th>Colour / size</th><th class="r">Qty</th></tr></thead><tbody>
  ${o.items.map((i) => `<tr><td>${esc(i.title)}</td><td>${esc([i.colorName, i.size].filter(Boolean).join(" / "))}</td><td class="r">${i.quantity}</td></tr>`).join("")}
  </tbody></table>
  ${o.customerNote ? `<p class="muted">Customer note: ${esc(o.customerNote)}</p>` : ""}
  <div class="box">${cod ? `Collect cash: <strong>${esc(formatBDT(o.total))}</strong>` : `Paid (${esc(METHOD_LABEL[o.paymentMethod])}). Collect: <strong>৳0</strong>`}</div>
  ${o.courier ? `<p class="muted">Courier: ${esc(o.courier)}${o.trackingNumber ? ` · ${esc(o.trackingNumber)}` : ""}</p>` : ""}
  <script>window.onload=()=>{window.print()}</script></body></html>`);
  w.document.close();
}

// ─── New phone / WhatsApp order ─────────────────────────────────────────────
const DISTRICTS = ["Dhaka", "Chattogram", "Sylhet", "Rajshahi", "Khulna", "Barishal", "Rangpur", "Mymensingh", "Gazipur", "Narayanganj", "Cumilla", "Bogura", "Cox's Bazar", "Other"];

function NewOrderDrawer({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { products, siteSettings } = useStore();
  const [key] = useState(newIdempotencyKey);
  const [f, setF] = useState({
    source: "phone" as "phone" | "whatsapp", customerName: "", phone: "", district: "Dhaka", address: "", note: "",
    paymentMethod: "cod" as PaymentMethod, paymentReference: "", payerPhone: "", discount: 0,
  });
  const [lines, setLines] = useState([{ productId: products[0]?.id ?? "", variantIdx: 0, size: "", quantity: 1 }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const resolved = lines.map((l) => {
    const p = products.find((x) => x.id === l.productId);
    const v = p?.variants?.[l.variantIdx];
    return { l, p, v, size: l.size || v?.sizes?.[0] || "" };
  });
  const subtotal = resolved.reduce((s, r) => s + (r.p?.price ?? 0) * r.l.quantity, 0);
  const free = subtotal >= (siteSettings?.freeShippingThreshold || 10000);
  const delivery = free ? 0 : f.district === "Dhaka" ? siteSettings?.insideDhakaShipping || 80 : siteSettings?.outsideDhakaShipping || 130;
  const discount = Math.min(Math.max(0, f.discount || 0), Math.floor(subtotal * 0.3));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!isValidBdPhone(f.phone)) return setError("Enter a valid 11-digit Bangladesh mobile number.");
    if (resolved.some((r) => !r.p)) return setError("Choose a product for every line.");
    setBusy(true);
    try {
      const id = await createStaffOrder({
        idempotencyKey: key,
        source: f.source,
        customerName: f.customerName,
        phone: f.phone,
        district: f.district,
        address: f.address,
        note: f.note || undefined,
        paymentMethod: f.paymentMethod,
        paymentReference: f.paymentMethod === "cod" ? undefined : f.paymentReference,
        payerPhone: f.paymentMethod === "cod" ? undefined : f.payerPhone || undefined,
        discount,
        deliveryCharge: delivery,
        items: resolved.map((r) => ({
          productId: r.p!.id, variantId: r.v?.id, title: r.p!.title, colorName: r.v?.colorName,
          size: r.size, unitPrice: r.p!.price, quantity: r.l.quantity,
        })),
      });
      onCreated(id);
    } catch (err) {
      setError(err instanceof OrdersError ? err.message : "Couldn't create the order.");
      setBusy(false);
    }
  };

  return (
    <Drawer title={<p className="font-semibold text-text">New phone or WhatsApp order</p>} onClose={onClose}>
      <form onSubmit={submit} className="space-y-6" noValidate>
        <fieldset className="space-y-3">
          <legend className="text-sm font-semibold text-text mb-1">Customer</legend>
          <div className="adm-segmented" role="radiogroup" aria-label="Order came in by">
            {(["phone", "whatsapp"] as const).map((s) => (
              <button key={s} type="button" role="radio" aria-checked={f.source === s} onClick={() => setF({ ...f, source: s })}>{SOURCE_LABEL[s]}</button>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label htmlFor="n-name">Name</label><input id="n-name" required value={f.customerName} onChange={(e) => setF({ ...f, customerName: e.target.value })} /></div>
            <div><label htmlFor="n-phone">Phone</label><input id="n-phone" inputMode="tel" required value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="01XXXXXXXXX" /></div>
          </div>
          <div><label htmlFor="n-district">District</label>
            <select id="n-district" value={f.district} onChange={(e) => setF({ ...f, district: e.target.value })}>{DISTRICTS.map((d) => <option key={d}>{d}</option>)}</select>
          </div>
          <div><label htmlFor="n-address">Address</label><textarea id="n-address" rows={2} required value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></div>
          <div><label htmlFor="n-note">Customer note (optional)</label><input id="n-note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="text-sm font-semibold text-text mb-1">Items</legend>
          {resolved.map((r, idx) => (
            <div key={idx} className="p-3 rounded-xl border border-border bg-surface space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3 items-end">
                <div>
                  <label htmlFor={`p-${idx}`}>Product</label>
                  <select id={`p-${idx}`} value={r.l.productId} onChange={(e) => setLines(lines.map((x, i) => (i === idx ? { ...x, productId: e.target.value, variantIdx: 0, size: "" } : x)))}>
                    {products.map((p) => <option key={p.id} value={p.id}>{p.title} · {formatBDT(p.price)}</option>)}
                  </select>
                </div>
                {lines.length > 1 && (
                  <button type="button" className="adm-icon-btn adm-icon-btn-danger" aria-label="Remove item" onClick={() => setLines(lines.filter((_, i) => i !== idx))}><X className="h-4 w-4" /></button>
                )}
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor={`c-${idx}`}>Colour</label>
                  <select id={`c-${idx}`} value={r.l.variantIdx} onChange={(e) => setLines(lines.map((x, i) => (i === idx ? { ...x, variantIdx: Number(e.target.value), size: "" } : x)))}>
                    {(r.p?.variants ?? []).map((v, vi) => <option key={v.id} value={vi}>{v.colorName}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor={`s-${idx}`}>Size</label>
                  <select id={`s-${idx}`} value={r.size} onChange={(e) => setLines(lines.map((x, i) => (i === idx ? { ...x, size: e.target.value } : x)))}>
                    {(r.v?.sizes ?? []).map((s) => <option key={s}>{s}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor={`q-${idx}`}>Qty</label>
                  <input id={`q-${idx}`} type="number" min={1} max={20} value={r.l.quantity} onChange={(e) => setLines(lines.map((x, i) => (i === idx ? { ...x, quantity: Math.max(1, Math.min(20, Number(e.target.value) || 1)) } : x)))} />
                </div>
              </div>
            </div>
          ))}
          <button type="button" className="adm-btn adm-btn-secondary" onClick={() => setLines([...lines, { productId: products[0]?.id ?? "", variantIdx: 0, size: "", quantity: 1 }])}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Add another item
          </button>
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="text-sm font-semibold text-text mb-1">Payment</legend>
          <div className="adm-segmented" role="radiogroup" aria-label="Payment method">
            {(["cod", "bkash", "nagad"] as const).map((m) => (
              <button key={m} type="button" role="radio" aria-checked={f.paymentMethod === m} onClick={() => setF({ ...f, paymentMethod: m })}>{METHOD_LABEL[m]}</button>
            ))}
          </div>
          {f.paymentMethod !== "cod" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><label htmlFor="n-trx">TrxID</label><input id="n-trx" value={f.paymentReference} onChange={(e) => setF({ ...f, paymentReference: e.target.value })} /></div>
              <div><label htmlFor="n-payer">Paid from (optional)</label><input id="n-payer" inputMode="tel" value={f.payerPhone} onChange={(e) => setF({ ...f, payerPhone: e.target.value })} /></div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div><label htmlFor="n-discount">Discount (৳)</label><input id="n-discount" type="number" min={0} value={f.discount} onChange={(e) => setF({ ...f, discount: Number(e.target.value) || 0 })} /></div>
            <div className="flex flex-col justify-end"><p className="adm-help">Max 30% of the subtotal. Delivery: {delivery ? formatBDT(delivery) : "free"}.</p></div>
          </div>
        </fieldset>

        <div className="p-4 rounded-xl bg-surface border border-border text-sm space-y-1">
          <div className="flex justify-between text-muted"><span>Subtotal</span><span>{formatBDT(subtotal)}</span></div>
          {discount > 0 && <div className="flex justify-between text-muted"><span>Discount</span><span>−{formatBDT(discount)}</span></div>}
          <div className="flex justify-between text-muted"><span>Delivery</span><span>{delivery ? formatBDT(delivery) : "Free"}</span></div>
          <div className="flex justify-between font-semibold text-text"><span>Total</span><span>{formatBDT(Math.max(0, subtotal - discount + delivery))}</span></div>
        </div>

        {error && <p role="alert" className="adm-error">{error}</p>}
        <div className="flex gap-2">
          <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Create order</button>
          <button type="button" className="adm-btn adm-btn-secondary" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Drawer>
  );
}
