// Short links buyers tap in a deal text: /functions/v1/share?d=<share_id>&f=contract | f=<photo number>
// Looks up the deal, signs a 10-minute link to the file in the private bucket, and redirects to it.
// Buyers have no account, so this function does its own checks (only files on a deal with that share id).
const URL_ = Deno.env.get("SUPABASE_URL");
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };

const notFound = () => new Response("This link isn't available anymore.", { status: 404 });

Deno.serve(async (req) => {
  const u = new URL(req.url);
  const d = (u.searchParams.get("d") ?? "").replace(/[^a-f0-9]/g, "");
  const f = u.searchParams.get("f") ?? "contract";
  if (d.length !== 10) return notFound();

  const r = await fetch(`${URL_}/rest/v1/deals?share_id=eq.${d}&select=contract_path,photo_paths`, { headers: H });
  const deal = r.ok ? (await r.json())[0] : null;
  if (!deal) return notFound();

  const path = f === "contract" ? deal.contract_path : deal.photo_paths?.[Number(f)];
  if (!path) return notFound();

  const s = await fetch(`${URL_}/storage/v1/object/sign/deal-files/${path}`, {
    method: "POST",
    headers: { ...H, "Content-Type": "application/json" },
    body: JSON.stringify({ expiresIn: 600 }),
  });
  if (!s.ok) return notFound();
  const { signedURL } = await s.json();
  return new Response(null, { status: 302, headers: { Location: `${URL_}/storage/v1${signedURL}` } });
});
