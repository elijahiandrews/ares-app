// Where the web app's aerial map pictures come from. Web only (Leaflet).
//
// 1. Esri World Imagery, with Acq.Desk's own key (EXPO_PUBLIC_ESRI_KEY, set at build time):
//    sharp to house level. Esri's terms: an ArcGIS Location Platform account and key, the credit
//    line below on every map, and tiles are shown live, never saved or copied to our storage.
//    The free tier is 2,000,000 tiles a month; with pay-as-you-go off, Esri stops answering past it.
// 2. USGS The National Map (USDA NAIP aerial photos, public domain, no key, U.S. only):
//    used when there is no key or Esri stops answering. Its tiles stop at zoom 16, so the
//    picture is softer close in.
//
// The key is a publishable one: it ships in the page, so it must be limited to our site
// (referrers) and to the two basemap permissions when it is made.
// A new map source needs its terms checked, goes here, and /privacy names it.
import L from "leaflet";

const KEY = (process.env.EXPO_PUBLIC_ESRI_KEY ?? "").trim();

const ESRI_IMAGERY = "https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const ESRI_LABELS = "https://static-map-tiles-api.arcgis.com/arcgis/rest/services/static-basemap-tiles-service/v1/arcgis/imagery/labels/static/tile/{z}/{y}/{x}";
const ESRI_CREDIT = 'Powered by <a href="https://www.esri.com" target="_blank" rel="noopener">Esri</a> | Esri, Maxar, Earthstar Geographics, and the GIS User Community';

const USGS_IMAGERY = "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}";
const USGS_CREDIT = "Imagery: USDA, USGS The National Map";

/** Failed Esri pictures, with none loaded, before a map gives up on Esri. */
const GIVE_UP_AFTER = 4;

// Once Esri refuses in this tab (key missing, expired, wrong site, month's free tiles used up),
// later maps go straight to USGS instead of asking again.
let esriDown = false;

export const usingEsri = (): boolean => KEY !== "" && !esriDown;

/** How close maps fly to one house: Esri is sharp at 18; USGS is stretched past 16, so stop at 17. */
export const houseZoom = (): number => (usingEsri() ? 18 : 17);

function usgs(m: L.Map): void {
  L.tileLayer(USGS_IMAGERY, { maxNativeZoom: 16, maxZoom: 19, attribution: USGS_CREDIT }).addTo(m);
}

/** Adds the aerial picture (and, with Esri, its street and place labels unless `labels` is false) to a map. */
export function addImagery(m: L.Map, opts: { labels?: boolean } = {}): void {
  if (!usingEsri()) return usgs(m);
  const token = `?token=${encodeURIComponent(KEY)}`;
  const picture = L.tileLayer(ESRI_IMAGERY + token, { maxZoom: 19, attribution: ESRI_CREDIT });
  // 512 px tiles, so one step out from Leaflet's 256 px zoom
  const labels = L.tileLayer(ESRI_LABELS + token, { tileSize: 512, zoomOffset: -1, maxZoom: 19, opacity: 0.7 });
  let loaded = 0;
  let failed = 0;
  picture.on("tileload", () => {
    loaded++;
  });
  picture.on("tileerror", () => {
    failed++;
    if (loaded > 0 || failed < GIVE_UP_AFTER || esriDown) return;
    esriDown = true;
    picture.remove();
    labels.remove();
    usgs(m);
    if (m.getZoom() > houseZoom()) m.setZoom(houseZoom());
  });
  // labels are a nicety: if they don't answer, the picture stays
  let labelFails = 0;
  labels.on("tileerror", () => {
    if (++labelFails >= GIVE_UP_AFTER) labels.remove();
  });
  picture.addTo(m);
  if (opts.labels !== false) labels.addTo(m);
}
