"use client";

import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Supabase connection.
 *
 * Set these at build time (GitHub Actions secrets, or .env.local for local dev):
 *   NEXT_PUBLIC_SUPABASE_URL       e.g. https://abcd1234.supabase.co
 *   NEXT_PUBLIC_SUPABASE_ANON_KEY  the "anon" / "publishable" key (safe to ship to browsers;
 *                                  row-level security in the database protects the data)
 *
 * Never put the service_role / secret key in the website.
 *
 * Without them the site runs in "local mode": orders are kept in this browser only,
 * using the same rules as the database, so the site can be demoed before the backend exists.
 */
const URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export const backendEnabled = Boolean(URL && ANON_KEY);

let clientPromise: Promise<SupabaseClient> | null = null;

/** The Supabase client, loaded on first use so pages that don't need it stay light. */
export function getSupabase(): Promise<SupabaseClient> {
  if (!backendEnabled) {
    return Promise.reject(new Error("The online backend isn't configured."));
  }
  if (!clientPromise) {
    clientPromise = import("@supabase/supabase-js").then(({ createClient }) =>
      createClient(URL, ANON_KEY, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          storageKey: "sn-auth",
        },
        global: { headers: { "x-client-info": "simply-noore-web" } },
      })
    );
  }
  return clientPromise;
}
