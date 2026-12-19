// Supabase client for Screen Vault accounts + library sync.
//
// The URL and publishable key below are PUBLIC client values, designed
// to ship inside web/mobile apps. Data is protected by Row Level
// Security (each signed-in user can only access their own rows), not
// by key secrecy. NEVER put the service-role key in this app — it
// bypasses RLS.
import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

export const SUPABASE_URL = 'https://bqesyjmopamsdcxcwxqm.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_Tu71XJvQqJfFYgRPQ-ahBw_uqSdxuMl';

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});
