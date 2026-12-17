import { fullAddress } from "./format";
import { Platform } from "react-native";
import { File } from "expo-file-system";
import { SUPABASE_URL, supabase } from "./supabase";
import { logEvent, type DealRow } from "./data";

export interface PickedFile {
  uri: string;
  name?: string | null;
  mimeType?: string | null;
}

const COLS = "*";

async function uid() {
  const { data } = await supabase.auth.getUser();
  if (!data.user) throw new Error("Sign in again.");
  return data.user.id;
}

const ext = (f: PickedFile) =>
  (f.name?.split(".").pop() || f.mimeType?.split("/").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "jpg";

async function bytesOf(f: PickedFile): Promise<ArrayBuffer> {
  // web pickers give blob: URLs; native gives file:// paths
  if (Platform.OS === "web") return (await fetch(f.uri)).arrayBuffer();
  return new File(f.uri).arrayBuffer();
}

async function upload(deal: DealRow, f: PickedFile, label: string) {
  // one folder per desk, so the owner and every teammate see the same contracts and photos (migration 0046)
  const path = `${deal.user_id ?? (await uid())}/${deal.id}/${label}-${Date.now()}.${ext(f)}`;
  const { error } = await supabase.storage.from("deal-files").upload(path, await bytesOf(f), {
    contentType: f.mimeType ?? (ext(f) === "pdf" ? "application/pdf" : "image/jpeg"),
  });
  if (error) throw new Error("Upload failed. Check your signal and try again.");
  return path;
}

export async function attachContract(deal: DealRow, f: PickedFile): Promise<DealRow> {
  const path = await upload(deal, f, "contract");
  const patch: Partial<DealRow> = { contract_path: path };
  // a signed contract means the deal is under contract
  if (["lead", "analyzing", "offer_sent"].includes(deal.stage)) {
    patch.stage = "under_contract";
    patch.next_step = "Send it to buyers";
  }
  const { data, error } = await supabase.from("deals").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", deal.id).select(COLS).single();
  if (error || !data) throw new Error("Couldn't save the contract. Try again.");
  await logEvent(deal.id, { kind: "doc", agent: "closer", body: `Signed purchase agreement attached (${f.name ?? "file"})` });
  if (patch.stage) await logEvent(deal.id, { kind: "stage", agent: "closer", body: "Moved to Under contract" });
  return data as DealRow;
}

export async function addPhotos(deal: DealRow, files: PickedFile[]): Promise<DealRow> {
  const paths: string[] = [];
  for (const [i, f] of files.entries()) paths.push(await upload(deal, f, `photo${deal.photo_paths.length + i + 1}`));
  const { data, error } = await supabase
    .from("deals")
    .update({ photo_paths: [...deal.photo_paths, ...paths], updated_at: new Date().toISOString() })
    .eq("id", deal.id)
    .select(COLS)
    .single();
  if (error || !data) throw new Error("Couldn't save the photos. Try again.");
  await logEvent(deal.id, { kind: "doc", agent: "closer", body: `${paths.length} photo${paths.length > 1 ? "s" : ""} added` });
  return data as DealRow;
}

const shareUrl = (deal: Pick<DealRow, "share_id">, f: string) => `${SUPABASE_URL}/functions/v1/share?d=${deal.share_id}&f=${f}`;
const SITE = process.env.EXPO_PUBLIC_SITE_URL ?? "https://acqdesk.app";
/** One short link to the deal's public page: numbers, photos and the signed contract. */
export const dealPageLink = (deal: Pick<DealRow, "share_id">) => `${SITE}/?d=${deal.share_id}`;
export const contractLink = (deal: Pick<DealRow, "share_id">) => shareUrl(deal, "contract");
export const photoLinks = (deal: Pick<DealRow, "share_id" | "photo_paths">) => deal.photo_paths.map((_, i) => shareUrl(deal, String(i)));

export const zillowUrl = (address: string, zip: string) =>
  `https://www.zillow.com/homes/${encodeURIComponent(fullAddress(address, zip).replace(",", "").replace(/\s+/g, "-"))}_rb/`;
