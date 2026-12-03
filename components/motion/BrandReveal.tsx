"use client";

import React, { useEffect, useState, useRef, useCallback } from "react";
import { usePathname } from "next/navigation";
import { assetPath } from "@/lib/utils";

export function BrandReveal() {
  const pathname = usePathname();
  const isHome = pathname === "/";

  // Rendered into the homepage HTML so it is on screen from the first frame;
  // the boot script in app/layout.tsx hides it for returning visitors.
  const [isPlaying, setIsPlaying] = useState(isHome);
  const [isLeaving, setIsLeaving] = useState(false);
  const [isFast, setIsFast] = useState(false);
  const [stars, setStars] = useState<Array<{ id: number; left: string; top: string; delay: string }>>([]);

  const isLeavingRef = useRef(false);
  const isPlayingRef = useRef(false);

  const finishReveal = useCallback((fast = false) => {
    if (isLeavingRef.current) return;
    isLeavingRef.current = true;
    setIsFast(fast);
    setIsLeaving(true);

    try {
      sessionStorage.setItem("sn-intro-seen", "true");
    } catch (e) {
      // Ignore storage errors
    }

    // Immediately trigger entering transition on page body
    document.body.classList.add("entered");
    document.documentElement.classList.remove("lock");

    // Remove intro from DOM after animation completes
    const exitDuration = fast ? 300 : 700;
    setTimeout(() => {
      setIsPlaying(false);
      isPlayingRef.current = false;
      document.body.classList.add("entered");
      document.documentElement.classList.remove("lock");
    }, exitDuration);
  }, []);

  useEffect(() => {
    // If not home, unlock immediately
    if (!isHome) {
      document.body.classList.add("entered");
      document.documentElement.classList.remove("lock");
      setIsPlaying(false);
      isPlayingRef.current = false;
      return;
    }

    // Check session storage
    let alreadySeen = false;
    try {
      alreadySeen = sessionStorage.getItem("sn-intro-seen") === "true";
    } catch (e) {
      alreadySeen = false;
    }

    if (alreadySeen) {
      document.body.classList.add("entered");
      document.documentElement.classList.remove("lock");
      setIsPlaying(false);
      isPlayingRef.current = false;
      return;
    }

    // First time in session: run reveal (also when arriving here from another page)
    document.documentElement.classList.remove("no-intro");
    setIsPlaying(true);
    isPlayingRef.current = true;
    document.documentElement.classList.add("lock");
    document.body.classList.remove("entered");

    // Generate starry particles
    const starList = [];
    for (let i = 0; i < 20; i++) {
      starList.push({
        id: i,
        left: `${(i * 5.1 + Math.random() * 3).toFixed(1)}%`,
        top: `${(Math.random() * 90).toFixed(1)}%`,
        delay: `${(i * 0.2).toFixed(1)}s`,
      });
    }
    setStars(starList);

    // The reveal started at first paint, so count from page load, not from when JS ran
    const elapsed = typeof performance !== "undefined" ? performance.now() : 0;
    const autoTimer = setTimeout(() => {
      finishReveal(false);
    }, Math.max(600, 2600 - elapsed));

    // Failsafe timer: guarantee site is unlocked
    const failsafeTimer = setTimeout(() => {
      finishReveal(true);
    }, Math.max(1200, 3400 - elapsed));

    // Event listeners to skip on any user gesture (click, scroll, key, touch)
    const handleGesture = () => finishReveal(true);
    const handleKey = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" ||
        e.key === "Enter" ||
        e.key === " " ||
        e.key === "ArrowDown" ||
        e.key === "ArrowRight"
      ) {
        finishReveal(true);
      }
    };

    window.addEventListener("wheel", handleGesture, { passive: true });
    window.addEventListener("touchmove", handleGesture, { passive: true });
    window.addEventListener("keydown", handleKey);

    return () => {
      clearTimeout(autoTimer);
      clearTimeout(failsafeTimer);
      window.removeEventListener("wheel", handleGesture);
      window.removeEventListener("touchmove", handleGesture);
      window.removeEventListener("keydown", handleKey);
    };
  }, [isHome, finishReveal]);

  if (!isPlaying) return null;

  return (
    <div
      className={`intro ${isLeaving ? "leave" : ""} ${isFast ? "fast" : ""}`}
      id="intro"
      role="dialog"
      aria-modal="true"
      aria-label="Simply Nooré Welcome"
      onClick={() => finishReveal(true)}
      style={{ cursor: "pointer" }}
    >
      {/* Twinkling starlight dust */}
      <div className="stars" style={{ opacity: 1 }}>
        {stars.map((s) => (
          <i
            key={s.id}
            style={{ left: s.left, top: s.top, animationDelay: s.delay }}
          />
        ))}
      </div>

      <div className="intro-inner" style={{ pointerEvents: "auto" }}>
        {/* Brand emblem: the logo figure on its own sand ground */}
        <div className="mb-4 sm:mb-5 flex justify-center">
          <div className="intro-emblem animate-fadeup">
            <img
              src={assetPath("/logo/figure-dark.png")}
              alt=""
              width={560}
              height={465}
              decoding="async"
            />
          </div>
        </div>

        {/* Glow copy of the wordmark (only visible in dark mode, as before) */}
        <div className="wm-glow" aria-hidden="true">
          <img src={assetPath("/logo/wordmark-light.png")} alt="" width={880} height={192} />
        </div>

        {/* The logo wordmark rises from a mask, like the original letter rise */}
        <div className="wm">
          <span className="m">
            <span>
              <img
                className="wm-dark"
                src={assetPath("/logo/wordmark-dark.png")}
                alt="Simply Nooré"
                width={880}
                height={192}
              />
              <img
                className="wm-light"
                src={assetPath("/logo/wordmark-light.png")}
                alt=""
                aria-hidden="true"
                width={880}
                height={192}
              />
            </span>
          </span>
        </div>

        {/* Drawing hairline */}
        <span className="rule" />

        {/* Tagline */}
        <p className="tag">Modesty, Redefined.</p>

      </div>

      {/* Bottom corner controls */}
      <div className="intro-controls">
        <button
          className="skip"
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            finishReveal(true);
          }}
          aria-label="Skip intro"
        >
          Skip ✕
        </button>
      </div>
    </div>
  );
}
