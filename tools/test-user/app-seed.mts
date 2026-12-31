// Puts the made-up town into the private copy's database: the county's parcels and sales, the settings the live service
// runs with, and one made-up account with full comped access that hasn't been set up yet.
import { pathToFileURL } from "node:url";
import { makeWorld } from "./world";
const pg = (await import(pathToFileURL(process.env.PG_MODULE ?? "/tmp/sim/node_modules/pg/lib/index.js").href)).default;
const db = new pg.Client({ host: "127.0.0.1", port: 5499, user: "postgres", database: "app" });
await db.connect();
const w = makeWorld(Number(process.env.SEED ?? 7));
await db.query(`insert into detroit_parcels(parcel_id,address,zip,sqft,year_built,lot_sqft,style,lat,lng) select r.parcel_id,r.address,r.zip,r.sqft,r.year_built,4000,'SINGLE FAMILY',r.lat,r.lng from jsonb_to_recordset($1::jsonb) r(parcel_id text,address text,zip text,sqft int,year_built int,lat float8,lng float8)`,
  [JSON.stringify(w.houses.map((h) => ({ parcel_id: h.id, address: h.address, zip: h.zip, sqft: h.sqft, year_built: h.year, lat: h.lat, lng: h.lng })))]);
await db.query(`insert into detroit_sales(sale_id,parcel_id,address,sale_date,price,seller,buyer,terms,class,zip,lat,lng) select r.* from jsonb_to_recordset($1::jsonb) r(sale_id bigint,parcel_id text,address text,sale_date date,price numeric,seller text,buyer text,terms text,class text,zip text,lat float8,lng float8)`,
  [JSON.stringify(w.sales.map((s, i) => ({ sale_id: i + 1, parcel_id: s.parcelId, address: s.address, sale_date: s.saleDate, price: s.price, seller: s.seller, buyer: s.buyer, terms: "03-ARM'S LENGTH", class: "RESIDENTIAL-IMPROVED", zip: s.zip, lat: s.lat, lng: s.lng })))]);
await db.query("analyze detroit_parcels; analyze detroit_sales");
await db.query("update detroit_copy set finished_at='2027-01-04T07:00Z', started_at='2027-01-04T06:00Z'");
for (const [k, v] of Object.entries({ cron_token: "local-cron", value_method: "v3-full-sales", brain_model_budget_usd: "1", markets_live: "cook,philadelphia" })) await db.query("insert into app_config(key,value) values($1,$2) on conflict(key) do update set value=$2", [k, v]);
await db.query("insert into cron.job(jobname,schedule,command) values('sms-worker','* * * * *','Bearer local.anon.key') on conflict(jobname) do nothing");
await db.query("alter table auth.users disable trigger user"); // the launch waitlist gate is not what this tests
const u = (await db.query("insert into auth.users(email,encrypted_password,email_confirmed_at) values('marcus@example.com','port-ellery-7',now()) returning id")).rows[0].id;
await db.query("alter table auth.users enable trigger user");
await db.query("insert into profiles(id,email,comped) values($1,'marcus@example.com',true) on conflict(id) do update set comped=true", [u]);
console.log("seeded", w.houses.length, "houses", w.sales.length, "sales, account", u);
await db.end();
