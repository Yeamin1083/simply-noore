"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, LogOut, ShieldAlert } from "lucide-react";
import { backendEnabled, getSupabase } from "@/lib/supabase";
import { listOrders, whoami, type Order, type StaffProfile, OrdersError } from "@/lib/orders";
import { assetPath } from "@/lib/utils";
import { useStore } from "@/lib/store";

// ─── Staff session ──────────────────────────────────────────────────────────
type Phase = "loading" | "signed-out" | "recovery" | "no-access" | "ready";

interface AdminAuthValue {
  profile: StaffProfile;
  signOut: () => Promise<void>;
  mode: "online" | "local";
}

const AdminAuthContext = createContext<AdminAuthValue | null>(null);

export function useAdminAuth() {
  const v = useContext(AdminAuthContext);
  if (!v) throw new Error("useAdminAuth must be used inside AdminAuthGate");
  return v;
}

function friendlyAuthError(message: string) {
  if (/invalid login credentials/i.test(message)) return "That email and password don't match a staff account.";
  if (/email not confirmed/i.test(message)) return "This email hasn't been confirmed yet. Check the inbox for the confirmation link.";
  if (/rate limit|too many/i.test(message)) return "Too many attempts. Wait a few minutes and try again.";
  if (/password should be|weak/i.test(message)) return "Choose a longer password (at least 10 characters).";
  if (/fetch|network/i.test(message)) return "Couldn't reach the server. Check your connection and try again.";
  return message || "Something went wrong. Please try again.";
}

export function AdminAuthGate({ children }: { children: React.ReactNode }) {
  const [phase, setPhase] = useState<Phase>(backendEnabled ? "loading" : "ready");
  const [profile, setProfile] = useState<StaffProfile>({ email: "demo@local", role: "owner", displayName: "Demo" });

  const loadProfile = useCallback(async () => {
    try {
      const p = await whoami();
      setProfile(p);
      setPhase(p.role ? "ready" : "no-access");
    } catch {
      setPhase("signed-out");
    }
  }, []);

  // Tracks the latest phase / recovery state for the auth listener (avoids stale closures)
  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;
  const recovering = useRef(false);

  useEffect(() => {
    if (!backendEnabled) return;
    let unsub: (() => void) | undefined;
    (async () => {
      const sb = await getSupabase();
      const { data } = sb.auth.onAuthStateChange((event, session) => {
        if (event === "PASSWORD_RECOVERY") {
          recovering.current = true;
          setPhase("recovery");
        } else if (event === "SIGNED_OUT") {
          setPhase("signed-out");
        } else if (event === "INITIAL_SESSION" || event === "SIGNED_IN") {
          if (!session) {
            if (event === "INITIAL_SESSION") setPhase("signed-out");
          } else if (!recovering.current && phaseRef.current !== "ready") {
            setPhase("loading");
            // Supabase advises against awaiting other calls inside this callback
            setTimeout(loadProfile, 0);
          }
        }
      });
      unsub = () => data.subscription.unsubscribe();
    })().catch(() => setPhase("signed-out"));
    return () => unsub?.();
  }, [loadProfile]);

  const signOut = useCallback(async () => {
    if (!backendEnabled) return;
    const sb = await getSupabase();
    await sb.auth.signOut();
    setPhase("signed-out");
  }, []);

  const value = useMemo<AdminAuthValue>(
    () => ({ profile, signOut, mode: backendEnabled ? "online" : "local" }),
    [profile, signOut]
  );

  if (phase === "loading") {
    return (
      <AuthScreen>
        <div className="flex items-center justify-center gap-2 py-10 text-muted" role="status">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
          Checking your sign-in…
        </div>
      </AuthScreen>
    );
  }
  if (phase === "signed-out") return <SignInForm />;
  if (phase === "recovery")
    return (
      <NewPasswordForm
        onDone={() => {
          recovering.current = false;
          setPhase("loading");
          loadProfile();
        }}
      />
    );
  if (phase === "no-access") {
    return (
      <AuthScreen>
        <div className="space-y-4 text-center">
          <ShieldAlert className="h-8 w-8 mx-auto text-[#B42318] dark:text-[#F97066]" aria-hidden="true" />
          <h1 className="font-serif text-2xl text-text">No admin access</h1>
          <p className="text-sm text-muted">
            You're signed in as <strong className="text-text">{profile.email}</strong>, but this account isn't on the staff list.
            Ask the owner to add you.
          </p>
          <button type="button" className="adm-btn adm-btn-secondary w-full" onClick={signOut}>
            <LogOut className="h-4 w-4" aria-hidden="true" /> Sign out
          </button>
        </div>
      </AuthScreen>
    );
  }

  return (
    <AdminAuthContext.Provider value={value}>
      <AdminOrdersProvider>{children}</AdminOrdersProvider>
    </AdminAuthContext.Provider>
  );
}

function AuthScreen({ children }: { children: React.ReactNode }) {
  const { theme } = useStore();
  return (
    <div className="admin-ui min-h-screen bg-bg text-text grid place-items-center px-4 py-10">
      <div className="w-full max-w-sm">
        <img
          src={assetPath(theme === "dark" ? "/logo/wordmark-light.png" : "/logo/wordmark-dark.png")}
          alt="Simply Nooré"
          width={880}
          height={192}
          className="h-8 w-auto mx-auto mb-6"
        />
        <div className="p-6 sm:p-7 rounded-2xl bg-surface border border-border shadow-[var(--shadow)]">{children}</div>
      </div>
    </div>
  );
}

function SignInForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"sign-in" | "forgot">("sign-in");
  const [sent, setSent] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const sb = await getSupabase();
      if (mode === "sign-in") {
        const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
      } else {
        const { error } = await sb.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: window.location.origin + assetPath("/admin/"),
        });
        if (error) throw error;
        setSent(true);
      }
    } catch (err) {
      setError(friendlyAuthError((err as Error).message));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthScreen>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div>
          <h1 className="font-serif text-2xl text-text">{mode === "sign-in" ? "Staff sign-in" : "Reset your password"}</h1>
          <p className="text-sm text-muted mt-1">
            {mode === "sign-in"
              ? "Sign in to manage orders."
              : "We'll email you a link to choose a new password."}
          </p>
        </div>

        {sent ? (
          <p role="status" className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 text-sm">
            If {email} belongs to a staff account, a reset link is on its way. Check the inbox (and spam).
          </p>
        ) : (
          <>
            <div>
              <label htmlFor="admin-email">Email</label>
              <input
                id="admin-email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            {mode === "sign-in" && (
              <div>
                <label htmlFor="admin-password">Password</label>
                <input
                  id="admin-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            )}
            {error && (
              <p role="alert" className="adm-error">
                {error}
              </p>
            )}
            <button type="submit" className="adm-btn adm-btn-primary w-full" disabled={busy || !email || (mode === "sign-in" && !password)}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {mode === "sign-in" ? "Sign in" : "Send reset link"}
            </button>
          </>
        )}

        <button
          type="button"
          className="text-sm text-muted hover:text-text underline underline-offset-4 w-full text-center"
          onClick={() => {
            setMode(mode === "sign-in" ? "forgot" : "sign-in");
            setError("");
            setSent(false);
          }}
        >
          {mode === "sign-in" ? "Forgot your password?" : "Back to sign-in"}
        </button>
      </form>
    </AuthScreen>
  );
}

function NewPasswordForm({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (password.length < 10) return setError("Use at least 10 characters.");
    if (password !== confirm) return setError("The two passwords don't match.");
    setBusy(true);
    try {
      const sb = await getSupabase();
      const { error } = await sb.auth.updateUser({ password });
      if (error) throw error;
      onDone();
    } catch (err) {
      setError(friendlyAuthError((err as Error).message));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthScreen>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div>
          <h1 className="font-serif text-2xl text-text">Choose a new password</h1>
          <p className="text-sm text-muted mt-1">At least 10 characters.</p>
        </div>
        <div>
          <label htmlFor="new-password">New password</label>
          <input id="new-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div>
          <label htmlFor="confirm-password">Repeat new password</label>
          <input id="confirm-password" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
        {error && <p role="alert" className="adm-error">{error}</p>}
        <button type="submit" className="adm-btn adm-btn-primary w-full" disabled={busy}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          Save password
        </button>
      </form>
    </AuthScreen>
  );
}

// ─── Orders shared across the admin (sidebar badge, dashboard, orders page) ─
interface AdminOrdersValue {
  orders: Order[];
  loading: boolean;
  error: string;
  lastLoaded: Date | null;
  refresh: () => Promise<void>;
}

const AdminOrdersContext = createContext<AdminOrdersValue | null>(null);

export function useAdminOrders() {
  const v = useContext(AdminOrdersContext);
  if (!v) throw new Error("useAdminOrders must be used inside AdminAuthGate");
  return v;
}

function AdminOrdersProvider({ children }: { children: React.ReactNode }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lastLoaded, setLastLoaded] = useState<Date | null>(null);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const list = await listOrders();
      setOrders(list);
      setError("");
      setLastLoaded(new Date());
    } catch (err) {
      setError(err instanceof OrdersError ? err.message : "Couldn't load orders.");
    } finally {
      setLoading(false);
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    refresh();
    // Keep the list fresh while the admin is open and visible
    const timer = setInterval(() => {
      if (!document.hidden) refresh();
    }, 30000);
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  const value = useMemo(() => ({ orders, loading, error, lastLoaded, refresh }), [orders, loading, error, lastLoaded, refresh]);
  return <AdminOrdersContext.Provider value={value}>{children}</AdminOrdersContext.Provider>;
}
