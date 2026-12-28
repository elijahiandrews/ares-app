import type { ArcCounty } from "./arcCounties";

/**
 * Parcel layers read one house at a time when someone searches (`_shared/anyHouse.ts`), never loaded as leads: they
 * have no owner names, or their server doesn't hand out pages, or a lead layer already covers the place. Same settings as `arcCountyList.ts`.
 * Left out on purpose: CAL FIRE's California statewide parcels, whose terms forbid commercial use (read Dec 27, 2026).
 */
export interface LookupLayer extends ArcCounty {
  /** The server answers only "what is at this spot" (ArcGIS identify), with the column names in capitals. */
  identify?: boolean;
}
export const LOOKUP_LAYERS: LookupLayer[] = [
  { id: "tx-statewide", state: "TX", label: "Texas land parcels (TxGIO StratMap, from the county appraisal districts)", layer: "https://feature.geographic.texas.gov/arcgis/rest/services/Parcels/stratmap_land_parcels_48_most_recent/MapServer/0", identify: true, page: 2000, order: "OBJECTID", mixed: true, fields: { id: "PROP_ID", idScope: "COUNTY", address: "SITUS_ADDR", zip: "SITUS_ZIP", owner: ["OWNER_NAME"], mail: ["MAIL_LINE2", "MAIL_CITY", "MAIL_STAT", "MAIL_ZIP"], mailState: "MAIL_STAT", yearBuilt: "YEAR_BUILT", value: "MKT_VALUE", use: "STAT_LAND_USE" }, terms: "Public domain (CC0) as published by the State of Texas; paging is switched off on the server, one spot at a time is answered.", checked: "2026-12-27" },
  { id: "wa-statewide", state: "WA", label: "Washington parcels (WaTech, all 39 counties)", layer: "https://services.arcgis.com/jsIt88o09Q0r1j8h/arcgis/rest/services/Current_Parcels/FeatureServer/0", page: 2000, order: "OBJECTID", mixed: true, fields: { id: "PARCEL_ID_NR", address: "SITUS_ADDRESS", zip: "SITUS_ZIP_NR", mail: [], use: "LANDUSE_CD" }, terms: "Open data, any purpose including commercial. No owner names, so state law on lists of people doesn't come up.", checked: "2026-12-27" },
  { id: "ar-statewide", state: "AR", label: "Arkansas parcels (county assessors, Arkansas GIS Office)", layer: "https://gis.arkansas.gov/arcgis/rest/services/FEATURESERVICES/Planning_Cadastre/FeatureServer/6", page: 200, order: "objectid", mixed: true, fields: { id: "countyid", address: "adrlabel", zip: "adrzip5", owner: ["ownername"], mail: [], value: "totalvalue", use: "parceltype" }, terms: "None posted.", checked: "2026-12-27" },
  { id: "ut-statewide", state: "UT", label: "Utah parcels (UGRC)", layer: "https://services1.arcgis.com/99lidPhWCzftIe9K/arcgis/rest/services/UtahStatewideParcels/FeatureServer/0", page: 2000, order: "OBJECTID", mixed: true, fields: { id: "PARCEL_ID", idScope: "County", address: "PARCEL_ADD", zip: "PARCEL_ZIP", mail: [] }, terms: "CC BY 4.0, Utah Geospatial Resource Center.", checked: "2026-12-27" },
  { id: "ca-los-angeles", state: "CA", label: "Los Angeles County parcels (Office of the Assessor)", layer: "https://public.gis.lacounty.gov/public/rest/services/LACounty_Cache/LACounty_Parcel/MapServer/0", page: 1000, order: "OBJECTID", mixed: true, fields: { id: "AIN", address: "SitusAddress", zip: "SitusZIP", mail: [], sqft: "SQFTmain1", yearBuilt: "YearBuilt1", use: "UseDescription" }, terms: "None posted on the county's public server. No owner names published.", checked: "2026-12-27" },
  // the lead layer (`ga-fulton`) has fresher owners but no values: this is the finished 2026 digest, with the county's appraisal
  { id: "ga-fulton-digest", state: "GA", label: "Fulton County (Atlanta), GA: 2026 tax digest", layer: "https://services1.arcgis.com/AQDHTHDrZzfsFsB5/arcgis/rest/services/Tax_Parcels_2026/FeatureServer/1", page: 2000, where: "LUCode IN ('101','106','107')", order: "OBJECTID", location: "centroid", fields: { id: "ParcelID", address: "Address", owner: ["Owner"], mail: ["OwnerAddr1", "OwnerAddr2"], value: "TotAppr", use: "LUCode" }, zipFromStreet: { street: ["AddrPreDir", "AddrStreet", "AddrSuffix", "AddrPosDir"], town: "TaxDist", mailZip: "OwnerAddr2" }, terms: "None posted.", checked: "2026-12-27" },
];
