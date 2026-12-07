#!/usr/bin/env python3
"""
Florida statewide property data, free from the Florida Department of Revenue (chapter 119 public records).

Downloads every county's tax roll (NAL: owner, mailing address, values, year built, size, use) and sale file
(SDF: recorded sales with price, month, qualification code), keeps only what Acq. Desk needs, and writes:
  out/fl_parcels.csv.gz  parcels worth >= MIN_JV, or built since NEW_BUILD_YEAR and worth >= NEW_BUILD_MIN_JV,
                         plus every parcel in a kept sale (its owner on the roll is the latest buyer)
  out/fl_sales.csv.gz    sales >= MIN_SALE since SALE_SINCE_YEAR (any parcel)
  out/summary.json       per-county counts, file dates and the header of each file type

No key or account is needed. Run in CI (the files are ~870 MB zipped); the app never downloads them.
Usage: python3 florida_dor.py [--year 2026] [--counties "Dade,Broward"] [--out out]
"""
import argparse, csv, gzip, io, json, os, sys, time, urllib.parse, urllib.request, zipfile

BASE = "https://floridarevenue.com/property/dataportal"
ROOT = "/property/dataportal/Documents/PTO Data Portal/Tax Roll Data Files"

MIN_JV = 1_500_000            # Florida "just value" runs below asking prices, so keep from $1.5M
NEW_BUILD_YEAR = 2023
NEW_BUILD_MIN_JV = 750_000    # a home finished in 2023+ may be valued before it's complete
MIN_SALE = 1_000_000
SALE_SINCE_YEAR = 2024

PARCEL_COLS = ["county_no", "parcel_id", "address", "city", "zip", "use_code", "just_value", "land_value",
               "year_built", "eff_year_built", "living_sqft", "land_sqft", "buildings", "units",
               "owner", "owner_addr1", "owner_addr2", "owner_city", "owner_state", "owner_zip",
               "last_sale_price", "last_sale_year", "last_sale_month", "last_sale_qual", "roll_year"]
SALE_COLS = ["county_no", "parcel_id", "sale_price", "sale_year", "sale_month", "qual_code",
             "multi_parcel", "or_book", "or_page", "clerk_no", "sale_id"]


def api_files(folder: str) -> list[dict]:
    path = urllib.parse.quote(f"{ROOT}/{folder}")
    url = f"{BASE}/_api/web/GetFolderByServerRelativeUrl('{path}')/Files?$select=Name,Length,ServerRelativeUrl,TimeLastModified"
    req = urllib.request.Request(url, headers={"Accept": "application/json;odata=nometadata", "User-Agent": "acqdesk-ingest"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)["value"]


def pick_folder(kind: str, year: int) -> tuple[str, list[dict]]:
    """Final roll if it's posted, else preliminary; falls back a year."""
    for y in (year, year - 1):
        for suffix in ("F", "P"):
            try:
                files = api_files(f"{kind}/{y}{suffix}")
                if files:
                    return f"{y}{suffix}", files
            except Exception as e:  # folder missing
                print(f"  {kind}/{y}{suffix}: {e}", file=sys.stderr)
    raise SystemExit(f"No {kind} files found")


def download(server_relative_url: str, tries: int = 3) -> bytes:
    url = "https://floridarevenue.com" + urllib.parse.quote(server_relative_url)
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "acqdesk-ingest"}), timeout=300) as r:
                return r.read()
        except Exception as e:
            print(f"  retry {i + 1}: {e}", file=sys.stderr)
            time.sleep(5 * (i + 1))
    raise RuntimeError(f"download failed: {url}")


def rows_of(zip_bytes: bytes):
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as z:
        name = next(n for n in z.namelist() if n.lower().endswith((".csv", ".txt")))
        with z.open(name) as f:
            text = io.TextIOWrapper(f, encoding="latin-1", newline="")
            reader = csv.DictReader(text)
            yield reader.fieldnames
            for row in reader:
                yield row


def num(v) -> int:
    try:
        return int(float((v or "0").strip() or 0))
    except ValueError:
        return 0


def g(row: dict, *keys: str) -> str:
    for k in keys:
        if k in row and row[k] is not None:
            return row[k].strip()
    return ""


def keep_parcel(row: dict) -> bool:
    jv = num(row.get("JV"))
    built = num(row.get("ACT_YR_BLT"))
    return jv >= MIN_JV or (built >= NEW_BUILD_YEAR and jv >= NEW_BUILD_MIN_JV)


def parcel_out(row: dict) -> list:
    return [g(row, "CO_NO"), g(row, "PARCEL_ID"), g(row, "PHY_ADDR1"), g(row, "PHY_CITY"), g(row, "PHY_ZIPCD"),
            g(row, "DOR_UC"), num(row.get("JV")), num(row.get("LND_VAL")), num(row.get("ACT_YR_BLT")) or "",
            num(row.get("EFF_YR_BLT")) or "", num(row.get("TOT_LVG_AREA")) or "", num(row.get("LND_SQFOOT")) or "",
            num(row.get("NO_BULDNG")) or "", num(row.get("NO_RES_UNTS")) or "",
            g(row, "OWN_NAME"), g(row, "OWN_ADDR1"), g(row, "OWN_ADDR2"), g(row, "OWN_CITY"),
            g(row, "OWN_STATE", "OWN_STATE_DOM"), g(row, "OWN_ZIPCD"),
            num(row.get("SALE_PRC1")) or "", num(row.get("SALE_YR1")) or "", num(row.get("SALE_MO1")) or "",
            g(row, "QUAL_CD1"), g(row, "ASMNT_YR")]


def keep_sale(row: dict) -> bool:
    return num(row.get("SALE_PRC")) >= MIN_SALE and num(row.get("SALE_YR")) >= SALE_SINCE_YEAR


def sale_out(row: dict) -> list:
    return [g(row, "CO_NO"), g(row, "PARCEL_ID"), num(row.get("SALE_PRC")), num(row.get("SALE_YR")),
            num(row.get("SALE_MO")), g(row, "QUAL_CD"), g(row, "MULTI_PAR_SAL"), g(row, "OR_BOOK"),
            g(row, "OR_PAGE"), g(row, "CLERK_NO"), g(row, "SALE_ID_CD")]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--year", type=int, default=time.gmtime().tm_year)
    ap.add_argument("--counties", default="", help="comma list of county names to limit to (e.g. Dade,Broward)")
    ap.add_argument("--out", default="out")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    only = [c.strip().lower() for c in a.counties.split(",") if c.strip()]
    sale_parcels: set[tuple[str, str]] = set()  # (county_no, parcel_id) of every kept sale: their owners are the buyers
    summary = {"source": "Florida Department of Revenue, Property Tax Oversight, Tax Roll Data Files",
               "filters": {"min_just_value": MIN_JV, "new_build_year": NEW_BUILD_YEAR, "new_build_min_just_value": NEW_BUILD_MIN_JV,
                           "min_sale": MIN_SALE, "sales_since_year": SALE_SINCE_YEAR},
               "counties": {}, "headers": {}}

    for kind, keep, shape, cols, fname in (
        ("SDF", keep_sale, sale_out, SALE_COLS, "fl_sales.csv.gz"),
        ("NAL", keep_parcel, parcel_out, PARCEL_COLS, "fl_parcels.csv.gz"),
    ):
        folder, files = pick_folder(kind, a.year)
        summary[f"{kind}_folder"] = folder
        with gzip.open(os.path.join(a.out, fname), "wt", newline="", encoding="utf-8") as out:
            w = csv.writer(out)
            w.writerow(cols)
            for f in sorted(files, key=lambda x: x["Name"]):
                name = f["Name"]
                if only and not any(name.lower().startswith(c) for c in only):
                    continue
                t0 = time.time()
                rows = rows_of(download(f["ServerRelativeUrl"]))
                header = next(rows)
                summary["headers"].setdefault(kind, header)
                total = kept = 0
                for row in rows:
                    total += 1
                    key = (g(row, "CO_NO"), g(row, "PARCEL_ID"))
                    if keep(row) or (kind == "NAL" and key in sale_parcels):
                        kept += 1
                        w.writerow(shape(row))
                        if kind == "SDF":
                            sale_parcels.add(key)
                county = name.split(" Final")[0].split(" Preliminary")[0]
                summary["counties"].setdefault(county, {})[kind] = {
                    "file": name, "modified": f["TimeLastModified"], "rows": total, "kept": kept}
                print(f"{kind} {name}: {kept}/{total} kept ({time.time() - t0:.0f}s)", flush=True)

    with open(os.path.join(a.out, "summary.json"), "w") as s:
        json.dump(summary, s, indent=1)
    print(json.dumps({k: v for k, v in summary.items() if k != "headers"})[:2000])


if __name__ == "__main__":
    main()
