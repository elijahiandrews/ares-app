import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase } from "./supabase";
import { deviceId } from "./phoneLink";

const KEY = "acqdesk.counted.day";

/**
 * Monthly users, Zillow-style (Scale Plan 10M §1): each device counts once a month. Called when a signed-in app opens;
 * it writes at most once a day per device (count_app_open, migration 0039). Sends only the random device id the app
 * already keeps and which kind of app this is. Failures are ignored: counting never gets in the user's way.
 */
export async function countAppOpen() {
  try {
    const day = new Date().toISOString().slice(0, 10);
    const last = Platform.OS === "web" ? window.localStorage.getItem(KEY) : await AsyncStorage.getItem(KEY);
    if (last === day) return;
    const surface = Platform.OS === "ios" || Platform.OS === "android" ? Platform.OS : "web";
    const { error } = await supabase.rpc("count_app_open", { p_device: await deviceId(), p_surface: surface });
    if (error) return; // before migration 0039 is applied the function doesn't exist
    if (Platform.OS === "web") window.localStorage.setItem(KEY, day);
    else await AsyncStorage.setItem(KEY, day);
  } catch {
    // never block the app on counting
  }
}
