# Extracting a Full SlabWare Inventory: Claude SOP

These notes let Claude (or a person) repeat a read-only public inventory audit on any SlabWare portal (`https://<name>.slabware.com`). It produces three reports plus a Bundles index with verified image URLs:

- **Inventory Brief:** every unique material, its details, sample image URL, and the number of bundles and slabs on hand.
- **Inventory Report:** every slab mapped to its bundle, block code, slab code, location, and image URL.
- **Locations:** every storage location, the slabs assigned there, and an estimate of the rack slots in use.
- **Bundles:** every bundle with its attributes, slab counts, locations used, primary image URL, and full list of resolved bundle image URLs.

Worked example: VSI Surfaces LLC (`vsisurfaces.slabware.com`), verified 14 Dec 2026. Result: 247 bundles, 4,069 slabs, 166 unique materials, and 4 locations (Sarasota, Pinellas Park, Tampa, and slabs with no location).

`scripts/slabware_inventory.py` automates every step below and serves as both fallback and independent checksum double-check.

## 1. How the portal exposes data

SlabWare portals are ASP.NET WebForms sites. The inventory grid loads through two public JSON "page methods". You do not need to log in, and every request is a `POST` with `Content-Type: application/json; charset=utf-8`.

| Endpoint | Body | Returns |
| --- | --- | --- |
| `/FullInventory.aspx/ObterListaBundles` | `{"inicio": <offset>, "json": "S"}` | `d.Bundles`: a JSON string holding an array of about 40 bundle summaries per page (`id`, `nomeMaterial`, `bloco`, `qtdChapas`, `fotoPrincipal`, …). `d` itself can also arrive as a string. Parse until you reach an array. |
| `/FullInventory.aspx/DetalheBundleNovo` | `{"IdBundle": <id>, "IdCampanha": null}` | `d.Bundle`: the full bundle record, including `fotoPrincipal`, `fotos[]`, and `chapas[]` (the list of individual slabs). |

You can confirm these by reading the page's own JavaScript. Clicking a bundle card calls `DetalheBundleNovo(id)`. A search of the site's scripts for `.aspx/` also turns up `ListProducts.aspx/ObterListaProdutos`, which is a separate catalog for tiles and sinks and is disabled on many portals.

The menu views ("List of Bundles", "New Arrivals", "On Sale", "Coming Soon", "Recommended") are all `FullInventory.aspx?...` filters of the same feed. The unfiltered feed is therefore the complete public inventory. Coming-soon bundles are included and flagged with `isComingSoon`.

### Field glossary (Portuguese field name -> meaning)

#### Bundle level (`d.Bundle`)

| Field | Meaning |
| --- | --- |
| `id` | SlabWare's internal bundle ID |
| `nomeMaterial` | Material name |
| `nomeComposicao` | Material type, e.g. Quartz or Granite. Strip trailing `" / "`. |
| `bloco` | Block code (quarry block or lot number) |
| `cavalete` | Bundle tag, shown with a leading `#`. A lone `#` means the tag is blank. |
| `acabamento` | Finish |
| `nomeEspessura` | Thickness |
| `nomeQualidade` | Quality |
| `classificacao` | Classification |
| `cor` | Color |
| `origem` | Origin |
| `localizacao` | Bundle-level location. Usually blank, so use the slab level. |
| `qtdChapas` | Number of slabs in this bundle |
| `slabsAvailable` | Slabs of the same material across all bundles, not this bundle |
| `totalSqft` | Total square footage of the bundle |
| `isComingSoon`, `expectedDate`, `arrivalDate`, `dataChegadaEstimada` | Incoming stock and its dates |
| `fotoPrincipal` | Primary photo path (either `/backendGranite/cadastros/bundles/fotos/<id>/<file>` or a generic `/images/...` placeholder when no photo exists) |
| `fotos` | Array of relative bundle photo paths (empty `[]` when no bundle-level photos are uploaded) |

#### Slab level (`chapas[]`)

| Field | Meaning |
| --- | --- |
| `Id` | Unique slab ID |
| `Numero` | Slab number within the block (usually numeric, sometimes text such as `TOULOUN4` or `#2`) |
| `Length`, `Height` | Size in inches |
| `TotalSqft` | Area (`Length × Height / 144`) |
| `Localizacao` | Yard or location name |
| `Reservada` | `true` if the slab is on hold |
| `PreOrderUser` | Name of whoever placed the hold. **Strip immediately — never persist or republish.** |
| `Foto` | Bare filename (e.g. `8e5d78a9-9fa0-405b-8728-ad222e324b1b.jpg`) when an individual slab photo exists |
| `Preco` | Price (always `"CALL"` or hidden unless logged in) |

## 2. Image URL extraction rules (required for every bundle)

Collect resolved, absolute `https://` image URLs for every bundle so etch can populate bundle and showroom photography during onboarding:

1. **Collect from three sources per bundle, in order, deduplicated:**
   - `d.Bundle.fotoPrincipal`
   - Every entry in `d.Bundle.fotos[]`
   - Every non-empty `Foto` filename on `d.Bundle.chapas[]`
2. **Resolve each value to an absolute URL:**
   - If the value already starts with `http://` or `https://`, keep it as-is.
   - If it starts with `/`, prefix `https://<host>` (for example, `https://vsisurfaces.slabware.com/backendGranite/cadastros/bundles/fotos/344/<file>.jpg`).
   - If it is a bare filename (typical for `chapas[].Foto` and `ObterListaBundles.fotoPrincipal`), resolve it to:
     `https://<host>/backendGranite/cadastros/bundles/fotos/<BundleID>/<filename>`
3. **Exclude placeholder images:**
   - Discard any path starting with `/images/` or `images/` (for example, `/images/006_700x400.png?&id=321`), which SlabWare returns in `fotoPrincipal` when a bundle has no uploaded photo.
4. **Record both bundle-level and slab-level image links:**
   - On each bundle: store `primary_image_url` (first real URL, or blank if none), `image_urls` (all deduplicated real URLs), and `photos` (count of real URLs).
   - On each slab: store its resolved `Foto` URL when present, falling back to the bundle's `primary_image_url` so every slab in a photographed bundle has an image link.
5. **Spot-check reachability:**
   - Verify with `HEAD` on a sample of resolved URLs that they return HTTP `200` with an `image/*` content type.

## 3. Collection steps

1. Open `https://<name>.slabware.com/FullInventory.aspx` first so the session receives cookies.
   - **Transport note:** Plain `curl` or Node `fetch` may receive Cloudflare HTTP `403`. Use a browser session or Python `requests.Session` (as in `scripts/slabware_inventory.py`).
2. Page through `ObterListaBundles`:
   - Start at `inicio = 0` and increment by the returned page size each time.
   - Stop when a page comes back empty or adds no new bundle IDs (some portals repeat the last page).
   - Key results by `id` so duplicates collapse.
3. Call `DetalheBundleNovo` for every bundle ID:
   - Use up to 6 concurrent requests with 3 retries each.
   - Strip `PreOrderUser` from every slab immediately on receipt.
   - Extract and resolve each bundle's `primary_image_url` and `image_urls` using Section 2.
   - Record any bundle ID that still fails.
4. Verify completeness before generating reports:
   - Number of detail records equals number of list records.
   - For every bundle, `len(chapas) == qtdChapas`.
   - All slab `Id` values are unique.
   - Record the sum of all slab IDs as a checksum (on VSI: `22,344,305`) and verify location totals sum to total slabs (on VSI: Sarasota 2,929, Pinellas Park 1,021, Tampa 26, blank 93 = 4,069).
   - Record how many bundles have at least one real image URL and the total unique image URLs captured.

## 4. Building the reports

- **Inventory Report (one row per slab):** slab ID, material, bundle ID, block code, bundle tag, slab #, slab code (`<Block>-<Slab #>`, or `B<BundleID>-<Slab #>` when block is blank), location (`(not assigned)` when blank), length, height, square feet (`=L*H/144`), thickness, finish, material type, status (`In stock` or `Incoming`), expected date, on hold, has photo, **Image URL**, and data-check note (flag sides under 24 inches as likely data-entry errors, e.g. VSI bundle 391 Monarch at 13" x 65").
- **Bundles (one row per bundle):** bundle metadata, slab counts, locations used, photo count, **Primary Image URL**, and **Image URLs** (newline-separated list of all unique resolved URLs for the bundle).
- **Inventory Brief (one row per unique material, case-insensitive):** attributes, live `COUNTIFS`/`SUMIFS` over `Bundles`, incoming stock, locations, block codes, most common slab size, and **Sample Image URL**.
- **Locations (one row per distinct `Localizacao`):** slabs on hand/incoming, bundles with slabs there, estimated rack slots (one slot per bundle or partial bundle at that yard; real slot counts if the portal puts rack codes in `Localizacao`), square feet, materials stored, and bundle tags.
- **About:** source portal, capture timestamp, bundle/slab/material/image counts, and field definitions.

## 5. What is deliberately left out

- **Hold names (`PreOrderUser`):** public on SlabWare, but name staff or customers. Strip immediately; record only `On Hold: Yes/No`.
- **Placeholder graphics:** `/images/...` fallback graphics returned when a bundle has no uploaded photo.
- **Prices:** hidden unless logged in.
- **Products catalog (`ListProducts.aspx`):** separate from slab inventory and disabled on many portals.

## 6. Running the script (fallback & double-check)

```bash
pip install requests openpyxl
python scripts/slabware_inventory.py vsisurfaces
python scripts/slabware_inventory.py --from-json vsisurfaces_raw.json --out report.xlsx
python scripts/slabware_inventory.py --browser-snippet
```
