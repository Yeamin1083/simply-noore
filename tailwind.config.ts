import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  darkMode: ["selector", '[data-theme="dark"]'],
  theme: {
    extend: {
      // Colours are CSS variables that change with the theme. color-mix lets
      // Tailwind opacity modifiers (bg-surface/95, border-border/40) work on them;
      // with plain var() those classes were silently dropped from the CSS.
      colors: {
        bg: "color-mix(in srgb, var(--bg) calc(<alpha-value> * 100%), transparent)",
        surface: "color-mix(in srgb, var(--surface) calc(<alpha-value> * 100%), transparent)",
        "surface-2": "color-mix(in srgb, var(--surface-2) calc(<alpha-value> * 100%), transparent)",
        text: "color-mix(in srgb, var(--text) calc(<alpha-value> * 100%), transparent)",
        muted: "color-mix(in srgb, var(--muted) calc(<alpha-value> * 100%), transparent)",
        border: "color-mix(in srgb, var(--border) calc(<alpha-value> * 100%), transparent)",
        accent: "color-mix(in srgb, var(--accent) calc(<alpha-value> * 100%), transparent)",
        "accent-ink": "color-mix(in srgb, var(--accent-ink) calc(<alpha-value> * 100%), transparent)",
        espresso: "color-mix(in srgb, var(--espresso) calc(<alpha-value> * 100%), transparent)",
        "espresso-2": "color-mix(in srgb, var(--espresso-2) calc(<alpha-value> * 100%), transparent)",
        peach: "color-mix(in srgb, var(--peach) calc(<alpha-value> * 100%), transparent)",
        rose: "color-mix(in srgb, var(--rose) calc(<alpha-value> * 100%), transparent)",
        blush: "color-mix(in srgb, var(--blush) calc(<alpha-value> * 100%), transparent)",
        sand: "color-mix(in srgb, var(--sand) calc(<alpha-value> * 100%), transparent)",
        champagne: "color-mix(in srgb, var(--champagne) calc(<alpha-value> * 100%), transparent)",
        "ice-bg": "color-mix(in srgb, var(--ice-bg) calc(<alpha-value> * 100%), transparent)",
        "ice-ink": "color-mix(in srgb, var(--ice-ink) calc(<alpha-value> * 100%), transparent)",
        "blue-deep": "color-mix(in srgb, var(--blue-deep) calc(<alpha-value> * 100%), transparent)",
        "blue-glow": "color-mix(in srgb, var(--blue-glow) calc(<alpha-value> * 100%), transparent)",
      },
      fontFamily: {
        serif: ["var(--font-cormorant)", "Cormorant Garamond", "Georgia", "serif"],
        sans: ["var(--font-inter)", "Inter", "-apple-system", "sans-serif"],
        bengali: ["var(--font-hind)", "Hind Siliguri", "sans-serif"],
      },
      letterSpacing: {
        widest: "0.16em",
        tightest: "-0.02em",
      },
      borderRadius: {
        stage: "28px",
        "stage-sm": "20px",
      },
      transitionTimingFunction: {
        "luxury-out": "cubic-bezier(0.22, 1, 0.36, 1)",
        "luxury-io": "cubic-bezier(0.65, 0, 0.35, 1)",
      },
      keyframes: {
        shimmer: {
          "0%": { transform: "translateX(-100%)" },
          "100%": { transform: "translateX(100%)" },
        },
        float: {
          "0%, 100%": { transform: "translateY(0px)" },
          "50%": { transform: "translateY(-6px)" },
        },
      },
      animation: {
        shimmer: "shimmer 2s infinite",
        float: "float 6s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};

export default config;
