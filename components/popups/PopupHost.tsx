"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import { useStore } from "@/lib/store";
import { assetPath } from "@/lib/utils";
import type { Popup } from "@/lib/types";

// Pages where a pop-up would get in the way
const BLOCKED_PATHS = ["/admin", "/checkout", "/order-success"];

const seenKey = (id: string) => `sn_popup_seen_${id}`;

const todayISO = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

function normalise(path?: string | null) {
  if (!path) return "/";
  const base = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/$/, "");
  let p = base && path.startsWith(base) ? path.slice(base.length) || "/" : path;
  if (p.length > 1) p = p.replace(/\/$/, "");
  return p;
}

/** Whether this pop-up may show on this page right now for this visitor */
export function isPopupEligible(p: Popup, path: string, shownThisPageLoad: Set<string>) {
  if (!p.active) return false;
  if (BLOCKED_PATHS.some((b) => path === b || path.startsWith(b + "/"))) return false;
  if (p.placement === "home" && path !== "/") return false;
  const today = todayISO();
  if (p.startDate && today < p.startDate) return false;
  if (p.endDate && today > p.endDate) return false;
  try {
    if (p.frequency === "once" && localStorage.getItem(seenKey(p.id))) return false;
    if (p.frequency === "session" && sessionStorage.getItem(seenKey(p.id))) return false;
  } catch {
    // storage unavailable: fall back to once per page load
  }
  if (shownThisPageLoad.has(p.id)) return false;
  return true;
}

function markSeen(p: Popup) {
  try {
    if (p.frequency === "once") localStorage.setItem(seenKey(p.id), "1");
    if (p.frequency === "session") sessionStorage.setItem(seenKey(p.id), "1");
  } catch {}
}

/** Calls cb once the brand reveal is over (it adds body.entered); gives up waiting after 5s */
function whenSiteEntered(cb: () => void) {
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    obs.disconnect();
    clearTimeout(fallback);
    cb();
  };
  const obs = new MutationObserver(() => {
    if (document.body.classList.contains("entered")) finish();
  });
  obs.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  const fallback = setTimeout(finish, 5000);
  if (document.body.classList.contains("entered")) finish();
  return () => {
    done = true;
    obs.disconnect();
    clearTimeout(fallback);
  };
}

export function PopupHost() {
  const pathname = usePathname();
  const { popups: storePopups } = useStore();
  const [popup, setPopup] = useState<Popup | null>(null);
  const [leaving, setLeaving] = useState(false);
  const shownRef = useRef<Set<string>>(new Set());

  // Pick a pop-up for this page
  useEffect(() => {
    const path = normalise(pathname);
    if (BLOCKED_PATHS.some((b) => path === b || path.startsWith(b + "/"))) {
      setPopup(null);
      return;
    }

    // Read the latest saved list so changes made in the admin (even in another tab) apply
    let list: Popup[] = storePopups;
    try {
      const saved = localStorage.getItem("sn_popups");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) list = parsed;
      }
    } catch {}

    const candidate = list.find((p) => isPopupEligible(p, path, shownRef.current));
    if (!candidate) return;

    let delayTimer: ReturnType<typeof setTimeout> | undefined;
    const stopWaiting = whenSiteEntered(() => {
      delayTimer = setTimeout(() => {
        shownRef.current.add(candidate.id);
        markSeen(candidate);
        setLeaving(false);
        setPopup(candidate);
      }, Math.max(0, candidate.delaySec) * 1000);
    });

    return () => {
      stopWaiting();
      if (delayTimer) clearTimeout(delayTimer);
    };
  }, [pathname, storePopups]);

  const close = useCallback(() => {
    setLeaving(true);
    setTimeout(() => {
      setPopup(null);
      setLeaving(false);
    }, 320);
  }, []);

  if (!popup) return null;
  return <PopupCard key={popup.id} popup={popup} leaving={leaving} onClose={close} />;
}

export function PopupCard({
  popup,
  leaving = false,
  onClose,
  preview = false,
}: {
  popup: Popup;
  leaving?: boolean;
  onClose: () => void;
  /** Admin preview: no backdrop, not fixed to the viewport */
  preview?: boolean;
}) {
  const durationMs = Math.max(3, popup.durationSec || 5) * 1000;
  const [remaining, setRemaining] = useState(durationMs);
  const [paused, setPaused] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const skipRef = useRef<HTMLButtonElement>(null);

  // Countdown that pauses while the visitor hovers, focuses or switches tabs
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let left = durationMs;
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      if (!paused && !document.hidden && !leaving) {
        left = Math.max(0, left - dt);
        if (barRef.current) barRef.current.style.transform = `scaleX(${left / durationMs})`;
        setRemaining((r) => (Math.ceil(r / 1000) !== Math.ceil(left / 1000) ? left : r));
        if (left <= 0) {
          onClose();
          return;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    // Continue from where we were if paused/resumed
    left = remaining;
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, leaving, durationMs, onClose]);

  // Escape closes; nothing else is blocked
  useEffect(() => {
    if (preview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, preview]);

  const seconds = Math.max(1, Math.ceil(remaining / 1000));
  const titleId = `popup-title-${popup.id}`;
  const hasImage = !!popup.imageUrl;

  const card = (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      className={`sn-pop-card ${leaving ? "is-leaving" : ""} ${hasImage ? "has-image" : ""}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setPaused(false);
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="sn-pop-media" aria-hidden="true">
        {hasImage ? (
          <img src={popup.imageUrl} alt="" style={{ animationDuration: `${durationMs + 1200}ms` }} />
        ) : (
          <div className="sn-pop-emblem">
            <img src={assetPath("/logo/figure-dark.png")} alt="" />
          </div>
        )}
      </div>

      <div className="sn-pop-body">
        <span className="sn-pop-rule" aria-hidden="true" />
        <h2 id={titleId} className="sn-pop-title">
          {popup.title}
        </h2>
        {popup.message && <p className="sn-pop-message">{popup.message}</p>}

        <div className="sn-pop-actions">
          {popup.ctaLabel && popup.ctaHref && (
            popup.ctaHref.startsWith("http") ? (
              <a href={popup.ctaHref} target="_blank" rel="noopener noreferrer" className="sn-pop-cta" onClick={onClose}>
                {popup.ctaLabel}
              </a>
            ) : (
              <Link href={popup.ctaHref} className="sn-pop-cta" onClick={onClose}>
                {popup.ctaLabel}
              </Link>
            )
          )}
          <button ref={skipRef} type="button" className="sn-pop-skip" onClick={onClose}>
            Skip
            <span className="sn-pop-count" aria-hidden="true">
              {paused ? "paused" : `${seconds}s`}
            </span>
          </button>
        </div>
      </div>

      <button type="button" className="sn-pop-close" onClick={onClose} aria-label="Close">
        <X className="h-4 w-4" />
      </button>

      <div className="sn-pop-progress" aria-hidden="true">
        <div ref={barRef} />
      </div>
    </div>
  );

  if (preview) return <div className="sn-pop-preview">{card}</div>;

  return (
    <div className={`sn-pop-layer ${leaving ? "is-leaving" : ""}`} onClick={onClose}>
      {card}
    </div>
  );
}
