"use client";

import React, { useEffect, useState } from "react";
import { Search, Package, Truck, CheckCircle2, Circle, XCircle, RotateCcw, Loader2, MessageCircle, Clock } from "lucide-react";
import { formatBDT } from "@/lib/utils";
import { useStore } from "@/lib/store";
import {
  trackOrder,
  OrdersError,
  isValidBdPhone,
  FULFILMENT_STEPS,
  METHOD_LABEL,
  type TrackedOrder,
  type FulfilmentStatus,
} from "@/lib/orders";

const STEP_LABEL: Record<FulfilmentStatus, string> = {
  pending: "Order placed",
  confirmed: "Confirmed",
  packed: "Packed",
  shipped: "On its way",
  delivered: "Delivered",
  cancelled: "Cancelled",
  returned: "Returned",
};

const PAYMENT_TEXT: Record<string, string> = {
  unpaid: "Pay in cash when it arrives",
  awaiting_verification: "We're checking your payment",
  verified: "Paid",
  rejected: "We couldn't confirm your payment. We'll contact you",
  refunded: "Refunded",
};

const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export default function TrackOrderPage() {
  const { siteSettings } = useStore();
  const [orderNumber, setOrderNumber] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<TrackedOrder | null | undefined>(undefined);

  const lookup = async (id: string, ph: string) => {
    setError("");
    if (!id.trim() || !ph.trim()) return setError("Enter your order number and the phone number you ordered with.");
    if (!isValidBdPhone(ph)) return setError("Enter the 11-digit mobile number you used at checkout.");
    setBusy(true);
    try {
      setResult(await trackOrder(id.trim(), ph));
    } catch (err) {
      setError(err instanceof OrdersError ? err.message : "Couldn't look up the order. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  // Opened from the confirmation page: /track-order?order=SN-…&phone=01…
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const id = q.get("order") ?? "";
    const ph = q.get("phone") ?? "";
    if (id && ph) {
      setOrderNumber(id);
      setPhone(ph);
      lookup(id, ph);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const whatsapp = (siteSettings?.contactPhone || "+880 1700 000000").replace(/\D/g, "");

  return (
    <div className="py-12 md:py-20 px-4 md:px-8 max-w-4xl mx-auto space-y-10 min-h-[75vh]">
      <div className="text-center space-y-2 max-w-lg mx-auto">
        <span className="text-xs uppercase tracking-widest text-accent-ink font-semibold font-mono">Order tracking</span>
        <h1 className="font-serif text-3xl md:text-5xl font-medium text-text">Track your order</h1>
        <p className="text-sm text-muted">Enter the order number from your confirmation and the phone number you ordered with.</p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          lookup(orderNumber, phone);
        }}
        className="p-6 md:p-8 rounded-2xl bg-surface border border-border shadow-sm max-w-xl mx-auto space-y-4"
        noValidate
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
          <div>
            <label htmlFor="track-order" className="text-muted font-medium block mb-1">Order number</label>
            <input
              id="track-order"
              type="text"
              value={orderNumber}
              onChange={(e) => setOrderNumber(e.target.value)}
              placeholder="SN-2612-10042"
              autoComplete="off"
              className="w-full p-3 rounded-lg bg-bg border border-border text-text font-mono uppercase focus:outline-none focus:border-accent-ink"
            />
          </div>
          <div>
            <label htmlFor="track-phone" className="text-muted font-medium block mb-1">Phone number</label>
            <input
              id="track-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="01712345678"
              className="w-full p-3 rounded-lg bg-bg border border-border text-text font-mono focus:outline-none focus:border-accent-ink"
            />
          </div>
        </div>

        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="w-full h-11 rounded-full bg-espresso text-bg dark:bg-accent dark:text-bg text-xs uppercase tracking-widest font-semibold flex items-center justify-center gap-2 hover:opacity-95 transition-all shadow-md disabled:opacity-70"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Search className="h-4 w-4" aria-hidden="true" />}
          <span>{busy ? "Looking up…" : "Track order"}</span>
        </button>
      </form>

      <div aria-live="polite">
        {result === null && !busy && (
          <div className="max-w-xl mx-auto p-6 rounded-2xl bg-surface border border-border text-center space-y-2">
            <p className="font-medium text-text">We couldn't find that order</p>
            <p className="text-sm text-muted">
              Check the order number on your confirmation, and use the same phone number you ordered with.
            </p>
          </div>
        )}
        {result && <TrackingResult order={result} whatsapp={whatsapp} />}
      </div>
    </div>
  );
}

function TrackingResult({ order, whatsapp }: { order: TrackedOrder; whatsapp: string }) {
  const ended = order.status === "cancelled" || order.status === "returned";
  const reachedAt = (s: FulfilmentStatus) =>
    order.timeline.filter((e) => e.status === s || (s === "pending" && e.kind === "placed")).at(-1)?.at;
  const currentIdx = FULFILMENT_STEPS.indexOf(order.status);
  const exchangeMsg = encodeURIComponent(`Hi Simply Nooré, I'd like to ask about an exchange for order ${order.id}.`);
  const helpMsg = encodeURIComponent(`Hi Simply Nooré, I have a question about order ${order.id}.`);

  return (
    <div className="p-6 md:p-8 rounded-2xl bg-surface border border-border space-y-8">
      <div className="flex flex-col sm:flex-row justify-between items-start gap-3 border-b border-border pb-5">
        <div className="space-y-1">
          <p className="font-mono text-base font-semibold text-text">{order.id}</p>
          <p className="text-sm text-muted">
            Placed {fmtDateTime(order.createdAt)} · delivering to {order.district}
          </p>
          <p className="text-sm text-muted">
            {METHOD_LABEL[order.paymentMethod]} · {PAYMENT_TEXT[order.paymentStatus] ?? order.paymentStatus}
          </p>
        </div>
        <span
          className={`px-3 py-1 rounded-full text-xs font-semibold ${
            ended
              ? "bg-red-500/10 text-red-700"
              : order.status === "delivered"
              ? "bg-emerald-500/15 text-emerald-700"
              : "bg-blue-500/10 text-blue-700"
          }`}
        >
          {STEP_LABEL[order.status]}
        </span>
      </div>

      {/* Progress */}
      {ended ? (
        <div className="flex items-start gap-3 p-4 rounded-xl border border-red-500/30 bg-red-500/5">
          {order.status === "cancelled" ? (
            <XCircle className="h-5 w-5 text-red-700 mt-0.5" aria-hidden="true" />
          ) : (
            <RotateCcw className="h-5 w-5 text-red-700 mt-0.5" aria-hidden="true" />
          )}
          <div className="text-sm">
            <p className="font-medium text-text">
              {order.status === "cancelled" ? "This order was cancelled" : "This order was returned"}
            </p>
            <p className="text-muted">
              {order.timeline.filter((e) => e.status === order.status).at(-1)?.message}
            </p>
          </div>
        </div>
      ) : (
        <ol className="grid grid-cols-1 sm:grid-cols-5 gap-3" aria-label="Order progress">
          {FULFILMENT_STEPS.map((s, i) => {
            const done = i <= currentIdx;
            const at = done ? reachedAt(s) : undefined;
            const Icon = s === "shipped" ? Truck : s === "delivered" ? Package : done ? CheckCircle2 : Circle;
            return (
              <li
                key={s}
                aria-current={i === currentIdx ? "step" : undefined}
                className={`p-3.5 rounded-xl border text-sm ${
                  done ? "bg-surface-2/50 border-border" : "border-dashed border-border opacity-60"
                }`}
              >
                <div className={`flex items-center gap-2 font-semibold ${done ? "text-emerald-700" : "text-muted"}`}>
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{STEP_LABEL[s]}</span>
                </div>
                <p className="text-xs text-muted mt-1">{at ? fmtDateTime(at) : done ? "" : "Not yet"}</p>
              </li>
            );
          })}
        </ol>
      )}

      {(order.courier || order.trackingNumber) && (
        <div className="flex items-start gap-3 text-sm">
          <Truck className="h-4 w-4 text-accent-ink mt-0.5" aria-hidden="true" />
          <p className="text-text">
            {order.courier && <>Courier: <strong>{order.courier}</strong></>}
            {order.trackingNumber && (
              <>
                {" "}· Tracking number: <strong className="font-mono select-all">{order.trackingNumber}</strong>
              </>
            )}
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Items and totals */}
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-text">What you ordered</h2>
          <ul className="text-sm divide-y divide-border border border-border rounded-xl">
            {order.items.map((i, idx) => (
              <li key={idx} className="flex justify-between gap-3 p-3">
                <span className="text-text">
                  {i.title}
                  <span className="block text-xs text-muted">
                    {[i.colorName, i.size && `Size ${i.size}`].filter(Boolean).join(" · ")} · ×{i.quantity}
                  </span>
                </span>
                <span className="text-text whitespace-nowrap">{formatBDT(i.unitPrice * i.quantity)}</span>
              </li>
            ))}
          </ul>
          <dl className="text-sm space-y-1 pt-1">
            {order.discount > 0 && (
              <div className="flex justify-between text-muted">
                <dt>Discount</dt>
                <dd>−{formatBDT(order.discount)}</dd>
              </div>
            )}
            <div className="flex justify-between text-muted">
              <dt>Delivery</dt>
              <dd>{order.deliveryCharge ? formatBDT(order.deliveryCharge) : "Free"}</dd>
            </div>
            <div className="flex justify-between font-semibold text-text">
              <dt>Total</dt>
              <dd>{formatBDT(order.total)}</dd>
            </div>
          </dl>
        </div>

        {/* History */}
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-text">History</h2>
          <ol className="space-y-3 border-l border-border pl-4">
            {order.timeline
              .slice()
              .reverse()
              .map((e, idx) => (
                <li key={idx} className="text-sm relative">
                  <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-accent-ink" aria-hidden="true" />
                  <p className="text-text">{e.message}</p>
                  <p className="text-xs text-muted flex items-center gap-1">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    {fmtDateTime(e.at)}
                  </p>
                </li>
              ))}
          </ol>
        </div>
      </div>

      <div className="pt-2 flex flex-col sm:flex-row gap-3 justify-between items-start sm:items-center text-sm border-t border-border pt-5">
        <span className="text-muted">Need to change the address or size? Message us and mention your order number.</span>
        <div className="flex gap-2 flex-wrap">
          {order.status === "delivered" && (
            <a
              href={`https://wa.me/${whatsapp}?text=${exchangeMsg}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-border text-text hover:bg-surface-2"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" /> Ask about an exchange
            </a>
          )}
          <a
            href={`https://wa.me/${whatsapp}?text=${helpMsg}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#128C4A] text-white hover:opacity-95"
          >
            <MessageCircle className="h-4 w-4" aria-hidden="true" /> WhatsApp us
          </a>
        </div>
      </div>
    </div>
  );
}
