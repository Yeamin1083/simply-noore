"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Search,
  Menu,
  X,
  Heart,
  ShoppingBag,
  Sun,
  Moon,
  Sparkles,
  ArrowRight,
  ChevronRight,
  ChevronDown,
  PhoneCall,
} from "lucide-react";
import { useStore } from "@/lib/store";
import { assetPath } from "@/lib/utils";
import { QuickSearchModal } from "@/components/search/QuickSearchModal";

type NavLinkItem = { href: string; en: string; bn: string };

// One list of destinations, shared by the desktop menu and the mobile drawer
const SHOP_LINKS: NavLinkItem[] = [
  { href: "/shop", en: "All pieces", bn: "সকল পোশাক" },
  { href: "/category/abayas", en: "Abayas", bn: "আবায়া" },
  { href: "/category/three-piece-sets", en: "Three-piece sets", bn: "থ্রি পিস সেট" },
  { href: "/category/corsets", en: "Corsets & belts", bn: "করসেট ও বেল্ট" },
  { href: "/drops", en: "New drop", bn: "নতুন ড্রপ" },
];

const EXPLORE_LINKS: NavLinkItem[] = [
  { href: "/style-finder", en: "Style finder", bn: "স্টাইল ফাইন্ডার" },
  { href: "/look-builder", en: "Build a look", bn: "লুক তৈরি করুন" },
  { href: "/fabrics", en: "Fabric guide", bn: "ফেব্রিক গাইড" },
  { href: "/journal", en: "Journal", bn: "জার্নাল" },
];

const HELP_LINKS: NavLinkItem[] = [
  { href: "/track-order", en: "Track your order", bn: "অর্ডার ট্র্যাক করুন" },
  { href: "/size-guide", en: "Size guide", bn: "সাইজ গাইড" },
  { href: "/delivery-returns", en: "Delivery & returns", bn: "ডেলিভারি ও রিটার্ন" },
  { href: "/contact", en: "Contact us", bn: "যোগাযোগ" },
];

const normalisePath = (p?: string | null) => (p && p !== "/" ? p.replace(/\/$/, "") : "/");

export function Navbar() {
  const pathname = usePathname();
  const {
    theme,
    toggleTheme,
    lang,
    toggleLang,
    cartCount,
    wishlist,
    setIsCartOpen,
  } = useStore();

  const [isScrolled, setIsScrolled] = useState(false);
  const [isHide, setIsHide] = useState(false);
  const [isPopping, setIsPopping] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [shopMenuOpen, setShopMenuOpen] = useState(false);
  const current = normalisePath(pathname);
  const isActive = (href: string) => current === href || (href !== "/" && current.startsWith(href + "/"));
  const shopActive = current === "/women" || SHOP_LINKS.some((l) => isActive(l.href));

  // Close mobile drawer on route change
  useEffect(() => {
    setMobileMenuOpen(false);
    setShopMenuOpen(false);
  }, [pathname]);

  // Close menus with Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShopMenuOpen(false);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    let lastY = 0;
    const onScroll = () => {
      const y = window.scrollY;
      setIsScrolled(y > 20);

      if (y > lastY + 8 && y > 140) {
        setIsHide(true);
      } else if (y < lastY - 8 || y < 140) {
        setIsHide(false);
      }
      lastY = y;
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (cartCount > 0) {
      setIsPopping(true);
      const t = setTimeout(() => setIsPopping(false), 300);
      return () => clearTimeout(t);
    }
  }, [cartCount]);

  // Lock body scroll when mobile menu is open
  useEffect(() => {
    if (mobileMenuOpen) {
      document.documentElement.classList.add("lock");
    } else {
      document.documentElement.classList.remove("lock");
    }
    return () => document.documentElement.classList.remove("lock");
  }, [mobileMenuOpen]);

  // Separate Admin navigation from Storefront navigation (after all hooks)
  if (pathname?.includes("/admin")) {
    return null;
  }

  return (
    <>
      <header
        className={`fixed left-0 right-0 top-0 z-50 transition-all duration-500 pointer-events-none px-3 sm:px-6 pt-3 sm:pt-4 ${
          isHide ? "-translate-y-full" : "translate-y-0"
        }`}
      >
        <nav
          className={`pointer-events-auto max-w-6xl mx-auto rounded-full transition-all duration-300 flex items-center justify-between px-3 sm:px-6 py-2.5 sm:py-3 ${
            isScrolled
              ? "bg-[#1C2620]/90 dark:bg-[#121614]/90 text-white shadow-2xl backdrop-blur-xl border border-white/15 dark:border-white/10"
              : "bg-[#24332A]/85 dark:bg-[#141816]/85 text-[#F6F3EA] dark:text-[#F7F7F4] shadow-xl backdrop-blur-lg border border-white/10"
          }`}
          aria-label="Main Navigation"
        >
          {/* Left: Mobile Menu Trigger + Desktop Nav Links */}
          <div className="flex items-center gap-1 sm:gap-6">
            {/* Mobile hamburger button */}
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-full hover:bg-white/10 transition-colors"
              aria-label="Open menu"
              aria-expanded={mobileMenuOpen}
            >
              <Menu className="w-5 h-5" />
            </button>

            {/* Desktop navigation: Shop (with categories), Style finder, Journal */}
            <div className="hidden lg:flex items-center gap-6 text-[12px] font-medium tracking-[0.14em] uppercase">
              <div
                className="relative"
                onMouseEnter={() => setShopMenuOpen(true)}
                onMouseLeave={() => setShopMenuOpen(false)}
              >
                <button
                  type="button"
                  onClick={() => setShopMenuOpen((o) => !o)}
                  aria-expanded={shopMenuOpen}
                  aria-controls="shop-menu"
                  className={`inline-flex items-center gap-1 py-1 uppercase tracking-[0.14em] transition-colors hover:text-[#DFCA9B] relative ${
                    shopActive || shopMenuOpen ? "text-[#DFCA9B]" : "opacity-90"
                  }`}
                >
                  {lang === "bn" ? "শপ" : "Shop"}
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-200 ${shopMenuOpen ? "rotate-180" : ""}`}
                    aria-hidden="true"
                  />
                  {shopActive && (
                    <span className="absolute -bottom-0.5 left-0 right-4 h-[2px] bg-[#DFCA9B] rounded-full" />
                  )}
                </button>

                {shopMenuOpen && (
                  // pt-4 bridges the gap so the menu stays open while the pointer moves into it
                  <div id="shop-menu" className="absolute left-0 top-full pt-4 z-50">
                    <div className="w-[420px] grid grid-cols-2 gap-6 p-5 rounded-2xl bg-[#1C2620] dark:bg-[#121614] text-[#F6F3EA] border border-white/15 shadow-2xl normal-case tracking-normal">
                      <div>
                        <p className="text-[10px] uppercase tracking-[0.16em] text-[#C3CDBF] mb-2">
                          {lang === "bn" ? "শপ" : "Shop"}
                        </p>
                        <ul className="space-y-0.5">
                          {SHOP_LINKS.map((l) => (
                            <li key={l.href}>
                              <Link
                                href={l.href}
                                aria-current={isActive(l.href) ? "page" : undefined}
                                className={`block px-2 py-1.5 -mx-2 rounded-lg text-sm transition-colors hover:bg-white/10 ${
                                  isActive(l.href) ? "text-[#DFCA9B] font-semibold" : "text-[#F6F3EA]"
                                }`}
                              >
                                {lang === "bn" ? l.bn : l.en}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-[0.16em] text-[#C3CDBF] mb-2">
                          {lang === "bn" ? "আবিষ্কার" : "Explore"}
                        </p>
                        <ul className="space-y-0.5">
                          {EXPLORE_LINKS.map((l) => (
                            <li key={l.href}>
                              <Link
                                href={l.href}
                                aria-current={isActive(l.href) ? "page" : undefined}
                                className={`block px-2 py-1.5 -mx-2 rounded-lg text-sm transition-colors hover:bg-white/10 ${
                                  isActive(l.href) ? "text-[#DFCA9B] font-semibold" : "text-[#F6F3EA]"
                                }`}
                              >
                                {lang === "bn" ? l.bn : l.en}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {[EXPLORE_LINKS[0], EXPLORE_LINKS[3]].map((l) => (
                <Link
                  key={l.href}
                  href={l.href}
                  aria-current={isActive(l.href) ? "page" : undefined}
                  className={`transition-colors hover:text-[#DFCA9B] relative py-1 ${
                    isActive(l.href) ? "text-[#DFCA9B] font-semibold" : "opacity-90"
                  }`}
                >
                  {lang === "bn" ? l.bn : l.en}
                  {isActive(l.href) && (
                    <span className="absolute -bottom-0.5 left-0 right-0 h-[2px] bg-[#DFCA9B] rounded-full" />
                  )}
                </Link>
              ))}
            </div>
          </div>

          {/* Center: Iconic Luxury Logo */}
          <Link
            href="/"
            className="flex items-center justify-center py-1 hover:opacity-85 transition-opacity"
            aria-label="Simply Nooré home"
          >
            <img
              src={assetPath("/logo/wordmark-light.png")}
              alt="Simply Nooré"
              width={880}
              height={192}
              className="h-6 sm:h-7 w-auto"
            />
          </Link>

          {/* Right: Curated Utility Actions */}
          <div className="flex items-center gap-1 sm:gap-2">
            {/* Quick Search */}
            <button
              onClick={() => setSearchOpen(true)}
              className="p-2 sm:p-2.5 rounded-full hover:bg-white/10 transition-colors"
              aria-label="Search collections"
              title="Search atelier collections"
            >
              <Search className="w-4 h-4" />
            </button>

            {/* Language Toggle */}
            <button
              onClick={toggleLang}
              className="hidden sm:inline-flex items-center text-[10px] font-semibold tracking-wider uppercase px-2.5 py-1 rounded-full border border-white/20 hover:bg-white/10 transition-colors"
              aria-label="Switch language"
            >
              {lang === "en" ? "EN | বাং" : "বাং | EN"}
            </button>

            {/* Theme Toggle (Light / Dark) */}
            <button
              onClick={toggleTheme}
              className="p-2 sm:p-2.5 rounded-full hover:bg-white/10 transition-transform active:scale-90"
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
              title={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
            >
              {theme === "light" ? (
                <Moon className="w-4 h-4 text-[#DFCA9B]" />
              ) : (
                <Sun className="w-4 h-4 text-amber-300" />
              )}
            </button>

            {/* Wishlist */}
            <Link
              href="/wishlist"
              className="hidden sm:flex relative p-2 sm:p-2.5 rounded-full hover:bg-white/10 transition-colors"
              aria-label="Wishlist"
              title="Saved Pieces"
            >
              <Heart
                className="w-4 h-4"
                fill={wishlist.length > 0 ? "currentColor" : "none"}
              />
              {wishlist.length > 0 && (
                <span className="absolute top-1 right-1 w-4 h-4 bg-[#DFCA9B] text-[#1A1410] font-bold text-[9px] rounded-full flex items-center justify-center">
                  {wishlist.length}
                </span>
              )}
            </Link>

            {/* Cart Button */}
            <button
              onClick={() => setIsCartOpen(true)}
              className="relative p-2 sm:p-2.5 rounded-full hover:bg-white/10 transition-colors"
              aria-label="Open your selection bag"
            >
              <ShoppingBag className="w-4 h-4" />
              {cartCount > 0 && (
                <span
                  className={`absolute top-0.5 right-0.5 min-w-[18px] h-[18px] px-1 bg-[#DFCA9B] text-[#0C0F0E] font-bold text-[10px] rounded-full flex items-center justify-center shadow-lg transition-transform ${
                    isPopping ? "scale-125" : "scale-100"
                  }`}
                >
                  {cartCount}
                </span>
              )}
            </button>
          </div>
        </nav>
      </header>

      {/* MOBILE FULL-EXPERIENCE NAVIGATION DRAWER */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex">
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-[var(--overlay)] backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />

          {/* Drawer Panel */}
          <div className="relative w-full max-w-sm h-full bg-surface dark:bg-[#121614] text-text border-r border-border shadow-2xl flex flex-col justify-between p-6 z-10 overflow-y-auto">
            {/* Header */}
            <div>
              <div className="flex items-center justify-between pb-6 border-b border-border/60">
                <Link
                  href="/"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center"
                  aria-label="Simply Nooré home"
                >
                  <img
                    src={assetPath(theme === "dark" ? "/logo/wordmark-light.png" : "/logo/wordmark-dark.png")}
                    alt="Simply Nooré"
                    width={880}
                    height={192}
                    className="h-7 w-auto"
                  />
                </Link>

                <button
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-muted"
                  aria-label="Close navigation menu"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Quick Search Bar inside Mobile Drawer */}
              <button
                onClick={() => {
                  setMobileMenuOpen(false);
                  setSearchOpen(true);
                }}
                className="w-full flex items-center gap-2.5 px-4 py-3 rounded-xl bg-bg border border-border text-muted text-sm my-6 hover:text-text hover:border-text/30 transition-colors"
              >
                <Search className="w-4 h-4" aria-hidden="true" />
                <span>{lang === "bn" ? "পোশাক বা ফেব্রিক খুঁজুন" : "Search pieces or fabrics"}</span>
              </button>

              {/* Navigation links, grouped the same way as the desktop menu */}
              <nav className="space-y-6 text-sm" aria-label="Site">
                {[
                  { title: lang === "bn" ? "শপ" : "Shop", links: SHOP_LINKS },
                  { title: lang === "bn" ? "আবিষ্কার" : "Explore", links: EXPLORE_LINKS },
                  { title: lang === "bn" ? "সহায়তা" : "Help", links: HELP_LINKS },
                ].map((group) => (
                  <div key={group.title}>
                    <p className="px-3 mb-1 text-[10px] uppercase tracking-[0.16em] text-muted">{group.title}</p>
                    <ul>
                      {group.links.map((l) => (
                        <li key={l.href}>
                          <Link
                            href={l.href}
                            onClick={() => setMobileMenuOpen(false)}
                            aria-current={isActive(l.href) ? "page" : undefined}
                            className={`flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors hover:bg-surface-2/70 ${
                              isActive(l.href) ? "bg-surface-2/70 text-accent-ink font-semibold" : "text-text"
                            }`}
                          >
                            <span>{lang === "bn" ? l.bn : l.en}</span>
                            <ChevronRight className="w-4 h-4 text-muted" aria-hidden="true" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}

                <Link
                  href="/wishlist"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-current={isActive("/wishlist") ? "page" : undefined}
                  className="flex items-center justify-between px-3 py-2.5 rounded-lg border border-border hover:bg-surface-2/70 transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <Heart className="w-4 h-4" aria-hidden="true" />
                    {lang === "bn" ? "পছন্দের তালিকা" : "Wishlist"}
                  </span>
                  <span className="text-xs text-muted">
                    {wishlist.length} {lang === "bn" ? "টি" : wishlist.length === 1 ? "piece" : "pieces"}
                  </span>
                </Link>
              </nav>
            </div>

            {/* Preferences and contact */}
            <div className="pt-6 mt-6 border-t border-border space-y-4">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs uppercase tracking-wider text-muted">
                  {lang === "bn" ? "ভাষা" : "Language"}
                </span>
                <div className="inline-flex p-0.5 rounded-full border border-border bg-bg" role="group" aria-label="Language">
                  {(["en", "bn"] as const).map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => lang !== code && toggleLang()}
                      aria-pressed={lang === code}
                      className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                        lang === code ? "bg-text text-bg" : "text-muted hover:text-text"
                      }`}
                    >
                      {code === "en" ? "English" : "বাংলা"}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3">
                <span className="text-xs uppercase tracking-wider text-muted">
                  {lang === "bn" ? "থিম" : "Appearance"}
                </span>
                <div className="inline-flex p-0.5 rounded-full border border-border bg-bg" role="group" aria-label="Appearance">
                  {(["light", "dark"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => theme !== mode && toggleTheme()}
                      aria-pressed={theme === mode}
                      className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                        theme === mode ? "bg-text text-bg" : "text-muted hover:text-text"
                      }`}
                    >
                      {mode === "light" ? <Sun className="w-3.5 h-3.5" aria-hidden="true" /> : <Moon className="w-3.5 h-3.5" aria-hidden="true" />}
                      {mode === "light" ? (lang === "bn" ? "লাইট" : "Light") : (lang === "bn" ? "ডার্ক" : "Dark")}
                    </button>
                  ))}
                </div>
              </div>

              {/* WhatsApp concierge */}
              <a
                href="https://wa.me/8801700000000?text=Hi%2C%20I'd%20like%20help%20choosing%20an%20outfit."
                target="_blank"
                rel="noopener noreferrer"
                className="w-full flex items-center justify-center gap-2 py-3 rounded-full bg-espresso text-bg dark:bg-[#DFCA9B] dark:text-[#0C0F0E] text-xs uppercase tracking-widest font-semibold shadow-md"
              >
                <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{lang === "bn" ? "হোয়াটসঅ্যাপে কথা বলুন" : "Chat on WhatsApp"}</span>
              </a>
            </div>
          </div>
        </div>
      )}

      {/* QUICK SEARCH MODAL */}
      <QuickSearchModal isOpen={searchOpen} onClose={() => setSearchOpen(false)} />
    </>
  );
}
