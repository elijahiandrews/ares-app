import "react-native-url-polyfill/auto";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient } from "@supabase/supabase-js";
import { AppState, Platform } from "react-native";
import { sampleFetch, sampleOn } from "./sample/backend";

// Public by design: the URL and anon key only allow what row-level security allows.
export const SUPABASE_URL = "https://hnonwatsxxmhwypbjtzt.supabase.co";
export const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhub253YXRzeHhtaHd5cGJqdHp0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUwNTU2NjIsImV4cCI6MjExMDYzMTY2Mn0.X7ImUYdCuXPQUDHj3I8pswwOF837SvkmCJhiyzgffMc";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  // The sample desk (signed-out visitors on the web) answers data calls from made-up data; otherwise this is plain fetch.
  global: { fetch: (input: RequestInfo | URL, init?: RequestInit) => sampleFetch(input, init) ?? fetch(input, init) },
  auth: {
    storage: Platform.OS === "web" ? undefined : AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    // On the web, pick up the session from Google sign-in and email links (#access_token=...).
    detectSessionInUrl: Platform.OS === "web",
  },
});

// The sample desk has no live updates: its listeners are quiet stand-ins, so nothing knocks on the real server.
const quiet = () => {
  const c: Record<string, unknown> = { __quiet: true, unsubscribe: async () => "ok" };
  c.on = () => c;
  c.subscribe = () => c;
  return c;
};
const realChannel = supabase.channel.bind(supabase);
const realRemove = supabase.removeChannel.bind(supabase);
(supabase as unknown as { channel: unknown }).channel = (...a: Parameters<typeof realChannel>) => (sampleOn() ? quiet() : realChannel(...a));
(supabase as unknown as { removeChannel: unknown }).removeChannel = (c: Parameters<typeof realRemove>[0]) =>
  (c as unknown as { __quiet?: boolean })?.__quiet ? Promise.resolve("ok") : realRemove(c);

// Keep the session fresh only while the app is open.
if (Platform.OS !== "web") {
  AppState.addEventListener("change", (state) => {
    if (state === "active") supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}

export interface Profile {
  id: string;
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
  /** Buy box (2026-11-28). min_fee above is the wholesaler's assignment fee; investors have no profit target (Dec 7). */
  mode: "investor" | "homebuyer" | "wholesaler";
  max_budget: number | null;
  sqft_min: number | null;
  sqft_max: number | null;
  year_built_min: number | null;
  /** Unused since Dec 23, 2026: nothing ever read it, so its switch was removed. The column stays. */
  off_market: boolean;
  /** The plan last paid for; only the server sets it. */
  plan?: string | null;
  /** Agents stay on at no charge. Set by the server only. */
  comped?: boolean;
  /** The agents' last run on this desk; null until the first. */
  agents_ran_at?: string | null;
  /** Buyer intros (migration 0048): the name and physical mailing address every intro carries (CAN-SPAM). */
  sender_name?: string | null;
  sender_address?: string | null;
  /** The user's own title company and lender (0051), named in Closer's checklist. */
  title_company?: string | null;
  title_contact?: string | null;
  lender?: string | null;
  lender_contact?: string | null;
  /** Desk Pro seats (2026-12-07): set in the app, not a database column. A teammate works inside the owner's desk. */
  team?: Team;
}

export interface TeamMember {
  id: string;
  email: string;
  status: "invited" | "active";
  /** Since migration 0046; older rows read as acquisitions. */
  role?: "acquisitions" | "viewer";
  invited_at: string;
  joined_at: string | null;
}
export interface Team {
  role: "owner" | "member";
  /** The signed-in person's role on this desk (migration 0046): owner, acquisitions or viewer. */
  my_role?: "owner" | "acquisitions" | "viewer";
  owner_id: string;
  owner_email: string | null;
  seats: number;
  members: TeamMember[];
}

/** Join the desk that invited this email (if any) and say which desk this person works in. Before migration 0032: null. */
export async function joinTeam(): Promise<Team | null> {
  const { data, error } = await supabase.rpc("join_team");
  if (error) return null;
  return (data as Team | null) ?? null;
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
