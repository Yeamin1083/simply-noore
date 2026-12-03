"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { Check, ArrowRight, MessageCircle, Truck, Search } from "lucide-react";
import { formatBDT } from "@/lib/utils";
import { useStore } from "@/lib/store";

interface LatestOrder {
  id: string;
  total: number;
  status: string;
  paymentStatus: string;
  paymentMethod: "cod" | "bkash" | "nagad" | "card";
  customerName: string;
  phone: string;
  district: string;
  items: string[];
}

const METHOD: Record<LatestOrder["paymentMethod"], string> = {
  cod: "Cash on delivery",
  bkash: "bKash",
  nagad: "Nagad",
  card: "Card",
};

export default function OrderSuccessPage() {
  const { siteSettings } = useStore();
  const [order, setOrder] = useState<LatestOrder | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem("sn_latest_order");
      if (saved) setOrder(JSON.parse(saved));
    } catch {}
    setChecked(true);
  }, []);

  const whatsappNumber = (siteSettings?.contactPhone || "+880 1700 000000").replace(/\D/g, "");
  const whatsappMessage = encodeURIComponent(
    order ? `Hi Simply Nooré, I just placed order ${order.id}.` : "Hi Simply Nooré, I just placed an order."
  );
  const awaitingPayment = order?.paymentStatus === "awaiting_verification";
  const trackHref = order ? `/track-order?order=${encodeURIComponent(order.id)}&phone=${order.phone}` : "/track-order";

  if (checked && !order) {
    return (
      <div className="py-24 px-4 max-w-md mx-auto text-center space-y-5">
        <h1 className="font-serif text-3xl text-text">Looking for your order?</h1>
        <p className="text-sm text-muted">
          Use your order number and phone number to see where it is.
        </p>
        <Link
          href="/track-order"
          className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-accent-ink text-bg text-sm font-semibold"
        >
          <Search className="h-4 w-4" aria-hidden="true" /> Track an order
        </Link>
      </div>
    );
  }
  if (!order) return <div className="min-h-[60vh]" aria-busy="true" />;

  return (
    <div className="py-16 md:py-24 px-4 md:px-8 max-w-2xl mx-auto text-center space-y-8">
      <div className="h-20 w-20 rounded-full bg-accent-ink/10 text-accent-ink mx-auto flex items-center justify-center border-2 border-accent-ink">
        <Check className="h-10 w-10 stroke-[2.5]" aria-hidden="true" />
      </div>

      <div className="space-y-2">
        <span className="text-xs uppercase tracking-widest text-accent-ink font-semibold font-mono">
          {awaitingPayment ? "Order received" : "Order placed"}
        </span>
        <h1 className="font-serif text-3xl md:text-5xl font-medium text-text">
          Thank you, {order.customerName.split(" ")[0]}
        </h1>
        <p className="text-sm text-muted">
          {awaitingPayment
            ? `We're checking your ${METHOD[order.paymentMethod]} payment. We'll confirm your order as soon as it's verified.`
            : "We've received your order and will confirm it shortly."}
        </p>
      </div>

      <div className="p-6 md:p-8 rounded-2xl bg-surface border border-border shadow-sm text-left space-y-4">
        <div className="flex justify-between items-baseline border-b border-border pb-4 gap-4">
          <div>
            <span className="text-xs uppercase tracking-wider text-muted block font-mono">Order number</span>
            <span className="font-mono text-lg font-semibold text-text select-all">{order.id}</span>
          </div>
          <div className="text-right">
            <span className="text-xs uppercase tracking-wider text-muted block">Total</span>
            <span className="font-serif text-lg font-semibold text-text">{formatBDT(order.total)}</span>
          </div>
        </div>

        <div className="text-sm space-y-1.5 text-muted border-b border-border pb-4">
          <p>
            <strong className="text-text">Deliver to:</strong> {order.customerName}, {order.district}
          </p>
          <p>
            <strong className="text-text">Payment:</strong> {METHOD[order.paymentMethod]}
            {awaitingPayment ? " · being checked" : order.paymentMethod === "cod" ? " · pay when it arrives" : ""}
          </p>
          <ul className="pt-1 space-y-0.5">
            {order.items.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>

        <div className="flex items-start gap-3 text-sm text-muted">
          <Truck className="h-4 w-4 text-accent-ink flex-shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Keep your order number. You can follow each step, from confirmation to delivery, on the tracking page.
          </span>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
        <Link
          href={trackHref}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full bg-accent-ink text-bg text-sm font-semibold hover:opacity-90 transition-opacity"
        >
          <Search className="h-4 w-4" aria-hidden="true" />
          <span>Track this order</span>
        </Link>
        <Link
          href={`https://wa.me/${whatsappNumber}?text=${whatsappMessage}`}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full bg-[#128C4A] text-white text-sm font-semibold hover:opacity-95 transition-opacity"
        >
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
          <span>Message us on WhatsApp</span>
        </Link>
        <Link
          href="/shop"
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full border border-border bg-surface text-text text-sm font-semibold hover:bg-surface-2 transition-colors"
        >
          <span>Keep shopping</span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
