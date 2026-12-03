"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useStore } from "@/lib/store";
import { assetPath } from "@/lib/utils";

const VIDEOS = [
  {
    id: 0,
    src: assetPath("/videos/hero-editorial-1.mp4"),
    poster: assetPath("/videos/hero-editorial-1.jpg"),
  },
  {
    id: 1,
    src: assetPath("/videos/hero-editorial-2.mp4"),
    poster: assetPath("/videos/hero-editorial-2.jpg"),
  },
];

export function CinematicVideoPlayer() {
  const { lang } = useStore();
  const [activeVideoIdx, setActiveVideoIdx] = useState(0);

  const videoRef1 = useRef<HTMLVideoElement>(null);
  const videoRef2 = useRef<HTMLVideoElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  // The second clip is only fetched once the first is playing
  const [loadSecond, setLoadSecond] = useState(false);
  const [inView, setInView] = useState(true);
  const [tabVisible, setTabVisible] = useState(true);

  // Only play while the player is on screen and the tab is visible (saves data and battery)
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { rootMargin: "120px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const onVis = () => setTabVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  // Play the visible clip, pause the hidden one
  useEffect(() => {
    const clips = [videoRef1.current, videoRef2.current];
    clips.forEach((v, i) => {
      if (!v) return;
      const shouldPlay = inView && tabVisible && i === activeVideoIdx && (i === 0 || loadSecond);
      if (shouldPlay) {
        v.muted = true;
        v.play().catch(() => {});
      } else {
        v.pause();
      }
    });
  }, [activeVideoIdx, inView, tabVisible, loadSecond]);

  // Start fetching the second clip once the first one is under way
  useEffect(() => {
    const v = videoRef1.current;
    if (!v) return;
    const start = () => setLoadSecond(true);
    if (v.readyState >= 3) {
      start();
      return;
    }
    v.addEventListener("playing", start, { once: true });
    const fallback = setTimeout(start, 4000);
    return () => {
      v.removeEventListener("playing", start);
      clearTimeout(fallback);
    };
  }, []);

  // Seamless auto-transition between both videos every 8.5 seconds (paused while off screen)
  useEffect(() => {
    if (!inView || !tabVisible || !loadSecond) return;
    const interval = setInterval(() => {
      setActiveVideoIdx((prev) => (prev === 0 ? 1 : 0));
    }, 8500);

    return () => clearInterval(interval);
  }, [inView, tabVisible, loadSecond]);

  return (
    <section ref={sectionRef} className="w-full max-w-[1440px] mx-auto px-2 sm:px-4 md:px-6 my-6 sm:my-10 select-none">
      <div className="relative w-full aspect-[16/10] sm:aspect-[16/9] lg:aspect-[21/9] min-h-[360px] sm:min-h-[460px] lg:min-h-[560px] rounded-2xl sm:rounded-3xl overflow-hidden shadow-2xl bg-black border border-border/40 dark:border-white/10 group flex items-center justify-center">
        {/* Layer 1: Video 1 */}
        <video
          ref={videoRef1}
          src={VIDEOS[0].src}
          poster={VIDEOS[0].poster}
          playsInline
          autoPlay
          muted
          loop
          preload="auto"
          className="absolute inset-0 w-full h-full object-cover pointer-events-none transition-opacity duration-1000 ease-in-out"
          style={{
            opacity: activeVideoIdx === 0 ? 1 : 0,
            zIndex: activeVideoIdx === 0 ? 2 : 1,
          }}
        />

        {/* Layer 2: Video 2 */}
        <video
          ref={videoRef2}
          src={loadSecond ? VIDEOS[1].src : undefined}
          poster={VIDEOS[1].poster}
          playsInline
          muted
          loop
          preload={loadSecond ? "auto" : "none"}
          className="absolute inset-0 w-full h-full object-cover pointer-events-none transition-opacity duration-1000 ease-in-out"
          style={{
            opacity: activeVideoIdx === 1 ? 1 : 0,
            zIndex: activeVideoIdx === 1 ? 2 : 1,
          }}
        />

        {/* Center: Subtle, dim Shop Collection button that lights up on hover/focus */}
        <div className="relative z-20 flex items-center justify-center">
          <Link
            href="/shop"
            className="group/btn relative inline-flex items-center gap-2.5 px-6 sm:px-8 py-3 rounded-full bg-black/35 hover:bg-black/80 active:bg-black/90 backdrop-blur-md text-white/60 hover:text-white border border-white/20 hover:border-[#DFCA9B] opacity-40 group-hover:opacity-90 hover:!opacity-100 text-xs sm:text-sm uppercase tracking-[0.22em] font-medium transition-all duration-300 hover:scale-105 active:scale-95 shadow-lg hover:shadow-2xl"
            aria-label="Shop Full Collection"
          >
            <span>{lang === "bn" ? "কালেকশন দেখুন" : "Shop Collection"}</span>
            <ArrowRight className="w-3.5 h-3.5 text-white/60 group-hover/btn:text-[#DFCA9B] transition-all duration-300 group-hover/btn:translate-x-1" />
          </Link>
        </div>
      </div>
    </section>
  );
}
