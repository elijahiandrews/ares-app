// Where the web app's aerial map pictures come from.
// USGS The National Map "USGSImageryOnly": USDA NAIP aerial photos, public domain, no account or key.
// Its tiles stop at zoom 16 (about 1.8 m a pixel in Detroit); Leaflet stretches them past that,
// so maps fly no closer than HOUSE_ZOOM. U.S. only.
// Any other source needs its terms checked first, and /privacy names the source: change both together.
export const IMAGERY_URL = "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}";
export const IMAGERY_OPTIONS = { maxNativeZoom: 16, maxZoom: 18, attribution: "Imagery: USDA, USGS The National Map" };
export const HOUSE_ZOOM = 17;
