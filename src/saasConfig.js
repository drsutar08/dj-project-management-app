// Your DJ Khata Supabase project. Both values are public by design: they only let the app ask for a login.
// What a login can do is limited by the database rules in supabase/schema.sql.
// Find them in Supabase: Project Settings → API → Project URL, and the publishable (anon) key.
//
// EXPO_PUBLIC_SAAS_URL / EXPO_PUBLIC_SAAS_ANON_KEY, when set while starting Expo, point a test copy of the app at
// another server (for example a local test server). Normal builds use the values below.
export const SAAS_URL = process.env.EXPO_PUBLIC_SAAS_URL || 'https://kwtgwvepdeupbqdljjog.supabase.co';
export const SAAS_ANON_KEY = process.env.EXPO_PUBLIC_SAAS_ANON_KEY || 'sb_publishable_FDI-tw5sM6MMRrzRq2HOEw_ZinmebG_';
