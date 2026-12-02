import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cachedClient: SupabaseClient | null = null;
let cachedKey: string | null = null;

/**
 * Returns a server-only singleton Supabase admin client using service_role credentials.
 * Returns `null` cleanly (without throwing) when SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY
 * are unset so local development and CI tests remain 100% functional without Supabase.
 */
export function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !serviceRoleKey) {
    cachedClient = null;
    cachedKey = null;
    return null;
  }

  const cacheKey = `${url}::${serviceRoleKey}`;
  if (cachedClient && cachedKey === cacheKey) {
    return cachedClient;
  }

  cachedClient = createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  cachedKey = cacheKey;
  return cachedClient;
}
