import { File } from "expo-file-system";
import type { LiveAnswer } from "./api";
import { SUPABASE_URL, supabase } from "./supabase";

export interface Deal {
  id: string;
  address: string;
  status: string | null;
  contract_path: string | null;
  photo_paths: string[];
  share_id: string;
}

export interface PickedFile {
  uri: string;
  name?: string | null;
  mimeType?: string | null;
}

const COLS = "id,address,status,contract_path,photo_paths,share_id";

async function uid() {
  const { data } = await supabase.auth.getUser();
  if (!data.user) throw new Error("Sign in again.");
  return data.user.id;
}

/** One deal per address per user. Created the first time you attach something or send it. */
export async function getDeal(address: string): Promise<Deal | null> {
  const { data } = await supabase.from("deals").select(COLS).eq("address", address).order("created_at").limit(1).maybeSingle();
  return (data as Deal | null) ?? null;
}

export async function ensureDeal(r: LiveAnswer): Promise<Deal> {
  const found = await getDeal(r.subject.address);
  if (found) return found;
  const { data, error } = await supabase
    .from("deals")
    .insert({
      user_id: await uid(),
      address: r.subject.address,
      status: "packaging",
      buyer_price: r.offer.maxOffer + r.offer.fee,
      next_step: "Attach the signed contract and photos",
    })
    .select(COLS)
    .single();
  if (error || !data) throw new Error("Couldn't start the deal. Try again.");
  return data as Deal;
}

const ext = (f: PickedFile) =>
  (f.name?.split(".").pop() || f.mimeType?.split("/").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "jpg";

async function upload(deal: Deal, f: PickedFile, label: string) {
  const path = `${await uid()}/${deal.id}/${label}-${Date.now()}.${ext(f)}`;
  const bytes = await new File(f.uri).arrayBuffer();
  const { error } = await supabase.storage.from("deal-files").upload(path, bytes, {
    contentType: f.mimeType ?? (ext(f) === "pdf" ? "application/pdf" : "image/jpeg"),
  });
  if (error) throw new Error("Upload failed. Check your signal and try again.");
  return path;
}

export async function attachContract(deal: Deal, f: PickedFile): Promise<Deal> {
  const path = await upload(deal, f, "contract");
  const { data, error } = await supabase.from("deals").update({ contract_path: path, next_step: "Send to buyers" }).eq("id", deal.id).select(COLS).single();
  if (error || !data) throw new Error("Couldn't save the contract. Try again.");
  return data as Deal;
}

export async function addPhotos(deal: Deal, files: PickedFile[]): Promise<Deal> {
  const paths: string[] = [];
  for (const [i, f] of files.entries()) paths.push(await upload(deal, f, `photo${deal.photo_paths.length + i + 1}`));
  const { data, error } = await supabase
    .from("deals")
    .update({ photo_paths: [...deal.photo_paths, ...paths] })
    .eq("id", deal.id)
    .select(COLS)
    .single();
  if (error || !data) throw new Error("Couldn't save the photos. Try again.");
  return data as Deal;
}

const shareUrl = (deal: Deal, f: string) => `${SUPABASE_URL}/functions/v1/share?d=${deal.share_id}&f=${f}`;
export const contractLink = (deal: Deal) => shareUrl(deal, "contract");
export const photoLinks = (deal: Deal) => deal.photo_paths.map((_, i) => shareUrl(deal, String(i)));

export const zillowUrl = (address: string, zip: string) =>
  `https://www.zillow.com/homes/${encodeURIComponent(`${address} Detroit, MI ${zip}`.replace(/\s+/g, "-"))}_rb/`;
