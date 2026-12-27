import { createClient, type SupabaseClient } from '@supabase/supabase-js';

type FavoriteRow = { user_id: string; word: string; saved: boolean };
type Database = { public: {
  Tables: { lexiflow_favorites: { Row: FavoriteRow; Insert: FavoriteRow; Update: Partial<FavoriteRow>; Relationships: [] } };
  Views: Record<string, never>; Functions: Record<string, never>;
} };

// Publishable browser key. Authorization is enforced by database RLS.
export const CLOUD_URL = 'https://hcwrzgdbnrwmsjbigmco.supabase.co';
export const CLOUD_PUBLIC_KEY = 'sb_publishable_HrUmMs7hE2FCN9tj4tL4xw_ku14lM_4';
let client: SupabaseClient<Database> | undefined;
export function cloudClient() {
  return client ??= createClient<Database>(CLOUD_URL, CLOUD_PUBLIC_KEY, {
    global: { fetch: async (input, init) => {
      const abort = new AbortController();
      const cancel = () => abort.abort();
      const signal = init?.signal;
      if (signal?.aborted) cancel();
      signal?.addEventListener('abort', cancel, { once: true });
      const timeout = setTimeout(cancel, 20000);
      try { return await fetch(input, { ...init, signal: abort.signal }); }
      finally { clearTimeout(timeout); signal?.removeEventListener('abort', cancel); }
    } },
  });
}
