"use client";

import React from "react";
import { Truck, ShieldCheck, RefreshCw, MessageSquare } from "lucide-react";

export function TrustSection() {

  const trustItems = [
    {
      icon: Truck,
      titleEn: "24h Priority Dhaka",
      descEn: "1–2 days inside Dhaka, 2–4 days nationwide via tracked courier.",
    },
    {
      icon: ShieldCheck,
      titleEn: "Cash on Delivery",
      descEn: "Inspect upon arrival or complete checkout seamlessly with bKash/Nagad.",
    },
    {
      icon: RefreshCw,
      titleEn: "7-Day Easy Exchange",
      descEn: "Request size or color exchange online in seconds via Track Order.",
    },
    {
      icon: MessageSquare,
      titleEn: "Nooré Concierge",
      descEn: "Direct WhatsApp styling assistance and size recommendations.",
    },
  ];

  return (
    <section className="py-16 md:py-24 px-4 md:px-8 border-t border-border/30 bg-surface/30">
      <div className="max-w-7xl mx-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
        {trustItems.map((item, idx) => {
          const Icon = item.icon;
          return (
            <div
              key={idx}
              className="flex flex-col items-center sm:items-start text-center sm:text-left space-y-3 p-4 rounded-xl"
            >
              <div className="h-10 w-10 rounded-full bg-accent-ink/10 text-accent-ink flex items-center justify-center">
                <Icon className="h-5 w-5" />
              </div>
              <h3 className="font-serif text-lg font-medium text-text">
                {item.titleEn}
              </h3>
              <p className="text-xs leading-relaxed text-muted max-w-xs">
                {item.descEn}
              </p>
            </div>
          );
        })}
      </div>
    </section>
  );
}
