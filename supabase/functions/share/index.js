// Public links in a deal text, for people with no account (buyers, title, attorneys).
//   /functions/v1/share?d=<share_id>&f=info      -> JSON for the deal page (address, numbers, photo + contract links)
//   /functions/v1/share?d=<share_id>&f=contract  -> redirect to the signed contract
//   /functions/v1/share?d=<share_id>&f=<n>       -> redirect to photo n
// Only files on the deal with that share id. Never returns the seller's price, the fee, or anyone's contact details.
const URL_ = Deno.env.get("SUPABASE_URL");
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type" };

const notFound = () => new Response("This link isn't available anymore.", { status: 404, headers: CORS });

async function sign(path, seconds) {
  const s = await fetch(`${URL_}/storage/v1/object/sign/deal-files/${path}`, {
    method: "POST",
    headers: { ...H, "Content-Type": "application/json" },
    body: JSON.stringify({ expiresIn: seconds }),
  });
  if (!s.ok) return null;
  const { signedURL } = await s.json();
  return `${URL_}/storage/v1${signedURL}`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const u = new URL(req.url);
  const d = (u.searchParams.get("d") ?? "").replace(/[^a-f0-9]/g, "");
  const f = u.searchParams.get("f") ?? "contract";
  if (d.length !== 10) return notFound();

  const cols = "address,zip,sqft,year_built,arv_low,arv_high,rehab,assignment_price,buyer_price,stage,contract_path,photo_paths,answer";
  const r = await fetch(`${URL_}/rest/v1/deals?share_id=eq.${d}&select=${cols}`, { headers: H });
  const deal = r.ok ? (await r.json())[0] : null;
  if (!deal || deal.stage === "dead") return notFound();

  if (f === "info") {
    const photos = [];
    for (const p of (deal.photo_paths ?? []).slice(0, 20)) {
      const url = await sign(p, 3600);
      if (url) photos.push(url);
    }
    const comps = (deal.answer?.valuation?.renovatedComps ?? []).slice(0, 4).map((c) => ({ address: c.address, price: c.price, saleDate: c.saleDate, sqft: c.sqft ?? null }));
    const body = {
      address: deal.address,
      zip: deal.zip,
      sqft: deal.sqft,
      yearBuilt: deal.year_built,
      arvLow: deal.arv_low,
      arvHigh: deal.arv_high,
      rehab: deal.rehab,
      price: deal.assignment_price ?? deal.buyer_price,
      comps,
      photos,
      contract: deal.contract_path ? await sign(deal.contract_path, 3600) : null,
    };
    return new Response(JSON.stringify(body), { headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }

  const path = f === "contract" ? deal.contract_path : deal.photo_paths?.[Number(f)];
  if (!path) return notFound();
  const url = await sign(path, 600);
  if (!url) return notFound();
  return new Response(null, { status: 302, headers: { ...CORS, Location: url } });
});
