import "react-native-url-polyfill/auto";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient } from "@supabase/supabase-js";
import { AppState, Platform } from "react-native";

// Public by design: the URL and anon key only allow what row-level security allows.
export const SUPABASE_URL = "https://hnonwatsxxmhwypbjtzt.supabase.co";
export const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhub253YXRzeHhtaHd5cGJqdHp0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUwNTU2NjIsImV4cCI6MjExMDYzMTY2Mn0.X7ImUYdCuXPQUDHj3I8pswwOF837SvkmCJhiyzgffMc";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storage: Platform.OS === "web" ? undefined : AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    // On the web, pick up the session from Google sign-in and email links (#access_token=...).
    detectSessionInUrl: Platform.OS === "web",
  },
});

// Keep the session fresh only while the app is open.
if (Platform.OS !== "web") {
  AppState.addEventListener("change", (state) => {
    if (state === "active") supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}

export interface Profile {
  id: string;
  /** Morning email with today's deals (migration 0028). Undefined until that migration is applied. */
  digest_email?: boolean;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  call_listening: boolean;
  home_state: string | null;
  markets: string[];
  strategy: "wholesale" | "flip" | "rental" | null;
  price_min: number | null;
  price_max: number | null;
  min_fee: number;
  buyer_percent_of_arv: number;
  onboarded_at: string | null;
  rehab_light: number;
  rehab_medium: number;
  rehab_heavy: number;
  /** Buy box (2026-11-28). min_fee above is the investor's profit target, or the wholesaler's assignment fee. */
  mode: "investor" | "homebuyer" | "wholesaler";
  max_budget: number | null;
  sqft_min: number | null;
  sqft_max: number | null;
  year_built_min: number | null;
  off_market: boolean;
}

/** True only while the user is signing themselves out on purpose (the Sign out button). */
let leaving = false;
export const isLeaving = () => leaving;
/** Sign out of this device only, on purpose. Any other loss of session keeps the user on their screen. */
export async function signOutHere() {
  leaving = true;
  try {
    await supabase.auth.signOut({ scope: "local" });
  } finally {
    setTimeout(() => (leaving = false), 1000);
  }
}
