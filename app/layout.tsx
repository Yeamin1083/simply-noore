import type { Metadata } from "next";
import "./globals.css";
import { StoreProvider } from "@/lib/store";
import { Navbar } from "@/components/navigation/Navbar";
import { BrandReveal } from "@/components/motion/BrandReveal";
import { CartDrawer } from "@/components/cart/CartDrawer";
import { QuickViewModal } from "@/components/product/QuickViewModal";
import { PopupHost } from "@/components/popups/PopupHost";

export const metadata: Metadata = {
  title: "Simply Nooré — Modesty, Redefined.",
  description:
    "Luxury editorial modest fashion atelier. Sculptural abayas, three-piece duster ensembles, and architectural corsetry designed in Dhaka.",
};

// Runs before the first paint:
// - applies the saved theme, so dark mode never flashes white on reload
// - decides whether the brand reveal (already in the homepage HTML) should show,
//   so returning visitors and other pages never see it flash
const BASE_PATH = (() => {
  const raw = process.env.NEXT_PUBLIC_BASE_PATH ?? (process.env.NODE_ENV === "production" ? "/simply-noore" : "");
  return raw === "/" ? "" : raw.replace(/\/$/, "");
})();

const bootScript = `(function(){var d=document.documentElement;try{var t=localStorage.getItem("sn_theme");d.setAttribute("data-theme",t==="dark"?"dark":"light")}catch(e){}try{var b=${JSON.stringify(BASE_PATH)},p=location.pathname;if(b&&p.indexOf(b)===0)p=p.slice(b.length);var home=p===""||p==="/"||p==="/index.html";var seen=false;try{seen=sessionStorage.getItem("sn-intro-seen")==="true"}catch(e){}if(home&&!seen){d.classList.add("lock")}else{d.classList.add("no-intro")}}catch(e){d.classList.add("no-intro")}})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: bootScript }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* Loaded here rather than via @import in CSS so fonts download in parallel with the stylesheet */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;1,500;1,600&family=Hind+Siliguri:wght@400;500;600&family=Inter:wght@400;500;600;700&display=swap" />
      </head>
      <body>
        <StoreProvider>
          {/* Landing auto animation with Next button */}
          <BrandReveal />

          <div className="stage top" id="top">
            <div className="grain" aria-hidden="true" />
            <Navbar />
            <main>{children}</main>
          </div>

          <CartDrawer />
          <QuickViewModal />
          <PopupHost />
        </StoreProvider>
      </body>
    </html>
  );
}
