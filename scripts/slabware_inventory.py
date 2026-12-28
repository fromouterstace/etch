#!/usr/bin/env python3
"""
slabware_inventory.py - pull every public listing from a SlabWare inventory portal
(https://<name>.slabware.com) and build three reports in one Excel workbook:

  1. Inventory Brief   - every unique material, its details, and how many bundles/slabs are on hand
  2. Inventory Report  - every slab mapped to its bundle, block code, slab code, location, and image URL
  3. Locations         - every storage location, slabs stored there, and an estimate of slots in use
  + Bundles            - every bundle with its primary image URL and all resolved bundle image URLs
  + About              - source, capture time, and field definitions

Usage
  pip install requests openpyxl
  python slabware_inventory.py vsisurfaces                  # fetch live + build workbook
  python slabware_inventory.py https://vsisurfaces.slabware.com --out vsi.xlsx
  python slabware_inventory.py --from-json vsisurfaces_raw.json   # rebuild from a saved capture

If the live fetch is blocked (some portals sit behind bot protection), open the portal's
Full Inventory page in a normal browser, paste the snippet printed by
`python slabware_inventory.py --browser-snippet` into the DevTools console, save the JSON it
downloads, then run with --from-json.

How it works (see docs/slabware-inventory-sop.md for detail)
  * POST /FullInventory.aspx/ObterListaBundles {inicio: offset, json: "S"} -> 40 bundles per page.
    Keep paging (offset += page size) until a page is empty or adds no new bundle ids.
  * POST /FullInventory.aspx/DetalheBundleNovo {IdBundle: id, IdCampanha: null} for every bundle
    -> bundle header (block, bundle tag, finish, thickness, fotoPrincipal, fotos...) plus `chapas`,
    one entry per slab with its number, size, yard location, and optional slab Foto filename.
"""
import argparse, datetime, json, os, re, sys, time
from collections import OrderedDict, defaultdict
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit

BROWSER_SNIPPET = r"""
(async () => {
  const post = (u, b) => fetch(u, {method:'POST', headers:{'Content-Type':'application/json; charset=utf-8'}, body:JSON.stringify(b)}).then(r => r.json());
  const list = {}; let off = 0;
  for (;;) {
    let d = (await post('/FullInventory.aspx/ObterListaBundles', {inicio: off, json: 'S'})).d;
    if (typeof d === 'string') d = JSON.parse(d);
    let b = d.Bundles; if (typeof b === 'string') b = JSON.parse(b);
    if (!b || !b.length) break;
    let fresh = 0; for (const x of b) if (!list[x.id]) { list[x.id] = x; fresh++; }
    if (!fresh) break; off += b.length;
  }
  const ids = Object.keys(list), details = []; const q = [...ids];
  await Promise.all(Array.from({length: 6}, async () => { while (q.length) { const id = +q.shift();
    for (let t = 0; t < 3; t++) { try {
      const b = (await post('/FullInventory.aspx/DetalheBundleNovo', {IdBundle: id, IdCampanha: null})).d.Bundle;
      for (const c of (b.chapas || [])) delete c.PreOrderUser;
      details.push(b); break;
    } catch (e) {} } } }));
  const out = {host: location.host, captured_at: new Date().toISOString(), list: Object.values(list), details};
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], {type: 'application/json'}));
  a.download = location.host.split('.')[0] + '_raw.json'; a.click();
  console.log('bundles', ids.length, 'details', details.length, 'slabs', details.reduce((s, b) => s + (b.chapas || []).length, 0));
})();
"""


# --------------------------------------------------------------------------- fetch
SLABWARE_REQUEST_PATHS = {
    ('GET', '/FullInventory.aspx'),
    ('POST', '/FullInventory.aspx/ObterListaBundles'),
    ('POST', '/FullInventory.aspx/DetalheBundleNovo'),
}


def is_allowed_slabware_request(method, url):
    try:
        parsed = urlsplit(url)
        host = (parsed.hostname or '').lower().rstrip('.')
        standard_port = parsed.port in (None, 443)
    except ValueError:
        return False
    labels = host.split('.')
    valid_labels = all(re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', label) for label in labels)
    return (
        parsed.scheme.lower() == 'https'
        and standard_port
        and not parsed.query
        and not parsed.fragment
        and not parsed.username
        and not parsed.password
        and host.endswith('.slabware.com')
        and valid_labels
        and (method.upper(), parsed.path) in SLABWARE_REQUEST_PATHS
    )


def norm_host(h):
    raw = h.strip()
    if '://' in raw:
        parsed = urlsplit(raw)
        if parsed.scheme.lower() != 'https' or parsed.username or parsed.password or parsed.port not in (None, 443):
            raise ValueError('Only HTTPS SlabWare portals on the standard port are supported.')
        host = parsed.hostname or ''
    else:
        host = raw.split('/')[0].split(':')[0]
    host = host.lower().rstrip('.')
    if '.' not in host:
        host += '.slabware.com'
    if not host.endswith('.slabware.com') or not re.fullmatch(r'[a-z0-9.-]+', host):
        raise ValueError('Only public SlabWare portal hosts are supported.')
    return host


def fetch(host, workers=6, pause=0.0):
    import requests

    class SlabWareFirewallSession(requests.Session):
        def request(self, method, url, *args, **kwargs):
            if not is_allowed_slabware_request(method, url):
                raise ValueError('SlabWare firewall blocked an unapproved host, method, or path.')
            kwargs['allow_redirects'] = False
            return super().request(method, url, *args, **kwargs)

    scheme = os.environ.get('SLABWARE_SCHEME', 'https')
    if scheme != 'https':
        raise ValueError('SlabWare portal requests must use HTTPS.')
    base = scheme + '://' + host
    s = SlabWareFirewallSession()
    s.trust_env = False
    s.headers.update({'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
                                    '(KHTML, like Gecko) Chrome/124.0 Safari/537.36',
                      'X-Requested-With': 'XMLHttpRequest', 'Referer': base + '/FullInventory.aspx'})
    initial = s.get(base + '/FullInventory.aspx', timeout=60, allow_redirects=False)
    if initial.is_redirect:
        raise RuntimeError('SlabWare portal redirects are not followed.')
    initial.raise_for_status()  # session cookie

    def post(path, body):
        for attempt in range(4):
            try:
                r = s.post(base + path, json=body, timeout=60,
                           headers={'Content-Type': 'application/json; charset=utf-8'},
                           allow_redirects=False)
                if r.is_redirect:
                    raise RuntimeError('SlabWare portal redirects are not followed.')
                r.raise_for_status()
                return r.json()['d']
            except Exception:
                if attempt == 3:
                    raise
                time.sleep(1.5 * (attempt + 1))

    listing, off = OrderedDict(), 0
    while True:
        d = post('/FullInventory.aspx/ObterListaBundles', {'inicio': off, 'json': 'S'})
        if isinstance(d, str):
            d = json.loads(d)
        b = d.get('Bundles') if isinstance(d, dict) else None
        if isinstance(b, str):
            b = json.loads(b)
        if not b:
            break
        fresh = 0
        for x in b:
            if x['id'] not in listing:
                listing[x['id']] = x
                fresh += 1
        if not fresh:
            break
        off += len(b)
        print(f'  list page: {len(listing)} bundles so far', file=sys.stderr)
        time.sleep(pause)

    def detail(i):
        bundle = post('/FullInventory.aspx/DetalheBundleNovo', {'IdBundle': i, 'IdCampanha': None})['Bundle']
        for c in bundle.get('chapas') or []:
            c.pop('PreOrderUser', None)
        return bundle

    with ThreadPoolExecutor(workers) as ex:
        details = list(ex.map(detail, list(listing)))
    print(f'  details: {len(details)} bundles, {sum(len(b.get("chapas") or []) for b in details)} slabs',
          file=sys.stderr)
    return {'host': host, 'captured_at': datetime.datetime.now().isoformat(timespec='seconds'),
            'list': list(listing.values()), 'details': details}


# --------------------------------------------------------------------------- normalise
def num(v):
    try:
        return float(str(v).replace(',', ''))
    except Exception:
        return None


def clean(v):
    return re.sub(r'\s+', ' ', str(v if v is not None else '')).strip()


def resolve_photo_url(value, host, bundle_id, scheme='https'):
    """Resolve a SlabWare bundle or slab photo path/filename into an absolute HTTPS URL.

    Returns None for blank values and SlabWare's generic placeholder images (e.g. /images/006_700x400.png).
    """
    if isinstance(value, dict):
        value = value.get('url') or value.get('Url') or value.get('caminho') or value.get('foto') or value.get('Foto')
    val = clean(value)
    if not val:
        return None
    low = val.lower()
    if low.startswith('/images/') or low.startswith('images/') or '/images/006_' in low:
        return None
    if low.startswith('http://') or low.startswith('https://'):
        return val
    if val.startswith('/'):
        return f'{scheme}://{host}{val}'
    return f'{scheme}://{host}/backendGranite/cadastros/bundles/fotos/{bundle_id}/{val}'


def collect_bundle_image_urls(bundle, host, scheme='https'):
    """Collect deduplicated absolute image URLs for a bundle (bundle photos first, then slab photos)."""
    bundle_id = int(bundle['id'])
    seen = OrderedDict()

    def add(raw_val):
        url = resolve_photo_url(raw_val, host, bundle_id, scheme)
        if url and url not in seen:
            seen[url] = True

    add(bundle.get('fotoPrincipal'))
    fotos = bundle.get('fotos')
    if isinstance(fotos, list):
        for item in fotos:
            add(item)
    elif isinstance(fotos, str):
        add(fotos)
    for c in bundle.get('chapas') or []:
        add(c.get('Foto'))
    return list(seen.keys())


def normalise(raw):
    host = raw['host']
    scheme = os.environ.get('SLABWARE_SCHEME', 'https')
    bundles, slabs = [], []
    for b in sorted(raw['details'], key=lambda x: int(x['id'])):
        comp = re.sub(r'\s*/\s*$', '', clean(b.get('nomeComposicao')))
        tag = clean(b.get('cavalete')).lstrip('#')
        block = clean(b.get('bloco'))
        soon = bool(b.get('isComingSoon'))
        bundle_id = int(b['id'])
        image_urls = collect_bundle_image_urls(b, host, scheme)
        primary_image_url = image_urls[0] if image_urls else None
        B = dict(id=bundle_id, material=clean(b.get('nomeMaterial')), type=comp, block=block, tag=tag,
                 finish=clean(b.get('acabamento')), quality=clean(b.get('nomeQualidade')),
                 thickness=clean(b.get('nomeEspessura')), cls=clean(b.get('classificacao')),
                 color=clean(b.get('cor')), origin=clean(b.get('origem')), loc=clean(b.get('localizacao')),
                 listed_slabs=int(num(b.get('qtdChapas')) or 0), portal_sqft=num(b.get('totalSqft')),
                 status='Incoming (coming soon)' if soon else 'In stock',
                 expected=clean(b.get('expectedDate') or b.get('dataChegadaEstimada')),
                 arrival=clean(b.get('arrivalDate')),
                 photos=len(image_urls),
                 primary_image_url=primary_image_url,
                 image_urls=image_urls)
        bundles.append(B)
        for c in b.get('chapas') or []:
            L, H = num(c.get('Length')), num(c.get('Height'))
            n = clean(c.get('Numero'))
            slab_image_url = resolve_photo_url(c.get('Foto'), host, bundle_id, scheme)
            flags = []
            if L is not None and H is not None and (L < 24 or H < 24):
                flags.append('Size looks wrong (side under 24 in)')
            slabs.append(dict(slab_id=int(c['Id']), bundle=B['id'], material=B['material'], type=comp,
                              block=block, tag=tag, num=n,
                              code=f"{block or 'B' + str(B['id'])}-{n}",
                              loc=clean(c.get('Localizacao')), L=L, H=H, thickness=B['thickness'],
                              finish=B['finish'], reserved=bool(c.get('Reservada')),
                              photo=bool(slab_image_url),
                              image_url=slab_image_url or primary_image_url,
                              status=B['status'], expected=B['expected'], note='; '.join(flags)))
    return bundles, slabs


def onboarding_payload(raw):
    """Return a privacy-filtered, checksummed inventory payload for onboarding."""
    bundles, slabs = normalise(raw)
    bundle_by_id = {bundle['id']: bundle for bundle in bundles}
    groups = OrderedDict()
    for slab in sorted(slabs, key=lambda item: (item['material'].lower(), item['bundle'], item['slab_id'])):
        stone_class = slab['type'] or 'Natural Stone'
        species = slab['material'] or 'Unclassified Stone'
        finish = slab['finish'] or 'Polished'
        key = slab['bundle']
        bundle = bundle_by_id.get(key, {})
        group = groups.setdefault(key, {
            'stoneClassName': stone_class,
            'speciesName': species,
            'finishName': finish,
            'bundleCode': slab['tag'] or f"B{slab['bundle']}",
            'blockCode': slab['block'],
            'slabCount': 0,
            'lengths': [],
            'widths': [],
            'imageUrls': list(bundle.get('image_urls') or []),
            'slabDetails': [],
        })
        group['slabCount'] += 1
        if slab['L'] is not None:
            group['lengths'].append(slab['L'])
        if slab['H'] is not None:
            group['widths'].append(slab['H'])
        if slab['code']:
            group['slabDetails'].append({
                'slabNo': slab['num'][:80],
                'blockCode': slab['block'][:80],
                'bundleCode': slab['tag'][:80],
                'lengthIn': slab['L'] or 120,
                'widthIn': slab['H'] or 72,
                'imageUrl': slab['image_url'],
            })
        if slab['image_url'] and slab['image_url'] not in group['imageUrls']:
            group['imageUrls'].append(slab['image_url'])

    items = []
    for group in groups.values():
        lengths = group.pop('lengths')
        widths = group.pop('widths')
        group['lengthIn'] = round(sum(lengths) / len(lengths), 1) if lengths else 120
        group['widthIn'] = round(sum(widths) / len(widths), 1) if widths else 72
        group['salesQuotePrice'] = None
        group['supplierName'] = raw.get('host', 'SlabWare inventory')
        group['notes'] = f"SlabWare bundle {group['bundleCode']}; deterministic check: {group['slabCount']} slab records."
        group['imageUrls'] = group['imageUrls'][:500]
        group['slabDetails'] = group['slabDetails'][:5000]
        items.append(group)

    listed_slab_count = sum(
        int(num(bundle.get('qtdChapas')) or 0)
        for bundle in raw.get('details', [])
    )
    slab_ids = [slab['slab_id'] for slab in slabs]
    count_mismatches = [
        {
            'bundleId': int(bundle.get('id') or 0),
            'listed': int(num(bundle.get('qtdChapas')) or 0),
            'captured': len(bundle.get('chapas') or []),
        }
        for bundle in raw.get('details', [])
        if int(num(bundle.get('qtdChapas')) or 0) != len(bundle.get('chapas') or [])
    ]
    return {
        'summary': (
            f"Deterministic SlabWare check: {len(bundles)} bundles, {len(slabs)} individual slabs, "
            f"{len({(bundle['type'].lower(), bundle['material'].lower(), bundle['finish'].lower()) for bundle in bundles})} materials, "
            f"checksum {sum(slab_ids)}."
        ),
        'items': items,
        'verification': {
            'bundleCount': len(bundles),
            'slabCount': len(slabs),
            'uniqueSlabIds': len(set(slab_ids)),
            'slabIdChecksum': sum(slab_ids),
            'listedSlabCount': listed_slab_count,
            'countMismatches': count_mismatches,
        },
    }


# --------------------------------------------------------------------------- workbook
def build(raw, out):
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Alignment
    from openpyxl.utils import get_column_letter as CL
    bundles, slabs = normalise(raw)
    host = raw['host']
    F = lambda **k: Font(**{'name': 'Arial', 'size': 10, **k})
    HEAD = PatternFill('solid', fgColor='305496')
    wb = Workbook()

    def sheet(title, headers, widths, first=False):
        ws = wb.active if first else wb.create_sheet()
        ws.title = title
        ws.append(headers)
        for i, w in enumerate(widths, 1):
            ws.column_dimensions[CL(i)].width = w
            c = ws.cell(1, i); c.font = F(bold=True, color='FFFFFF'); c.fill = HEAD
            c.alignment = Alignment(wrap_text=True, vertical='center')
        ws.freeze_panes = 'B2'
        return ws

    def finish(ws, wrap=()):
        for row in ws.iter_rows(min_row=2):
            for c in row:
                c.font = F()
                c.alignment = Alignment(vertical='top', wrap_text=c.column in wrap)
        ws.auto_filter.ref = ws.dimensions

    # ---- Inventory Report (one row per slab) - the source the other tabs count from
    n = len(slabs); last = n + 1
    rep = sheet('Inventory Report',
                ['Slab ID (system)', 'Material', 'Bundle ID', 'Block Code', 'Bundle Tag', 'Slab #',
                 'Slab Code (Block-Slab#)', 'Location', 'Length (in)', 'Height (in)', 'Sq Ft',
                 'Thickness', 'Finish', 'Material Type', 'Status', 'Expected Date', 'On Hold', 'Has Photo',
                 'Image URL', 'Data Check'],
                [14, 28, 10, 15, 13, 12, 22, 15, 11, 11, 10, 10, 11, 15, 20, 13, 9, 9, 52, 30])
    for s in sorted(slabs, key=lambda x: (x['material'].lower(), x['bundle'], x['slab_id'])):
        rep.append([s['slab_id'], s['material'], s['bundle'], s['block'] or None, s['tag'] or None, s['num'],
                    s['code'], s['loc'] or '(not assigned)', s['L'], s['H'], None, s['thickness'], s['finish'],
                    s['type'], s['status'], s['expected'] or None, 'Yes' if s['reserved'] else 'No',
                    'Yes' if s['photo'] else 'No', s['image_url'], s['note'] or None])
    for r in range(2, last + 1):
        rep.cell(r, 11).value = f'=IF(AND(ISNUMBER(I{r}),ISNUMBER(J{r})),ROUND(I{r}*J{r}/144,3),"")'
        rep.cell(r, 11).number_format = '#,##0.000'
        for c in (9, 10): rep.cell(r, c).number_format = '0.00'
    finish(rep, wrap=(20,))
    R = lambda col: f"'Inventory Report'!${col}$2:${col}${last}"

    # ---- Bundles (one row per bundle)
    bl = sheet('Bundles', ['Bundle ID', 'Material', 'Material Type', 'Block Code', 'Bundle Tag', 'Finish',
                           'Thickness', 'Quality', 'Classification', 'Color', 'Origin', 'Status',
                           'Expected Date', 'Arrival Date', 'Slabs Listed', 'Slabs in Report', 'Sq Ft',
                           'Locations Used', 'Photos', 'Primary Image URL', 'Image URLs'],
               [10, 28, 15, 15, 13, 10, 10, 11, 13, 9, 9, 20, 13, 13, 10, 10, 11, 30, 8, 52, 68])
    locs_by_bundle = defaultdict(set)
    for s in slabs: locs_by_bundle[s['bundle']].add(s['loc'] or '(not assigned)')
    for i, b in enumerate(sorted(bundles, key=lambda x: (x['material'].lower(), x['id'])), start=2):
        bl.append([b['id'], b['material'], b['type'], b['block'] or None, b['tag'] or None, b['finish'] or None,
                   b['thickness'], b['quality'], b['cls'], b['color'] or None, b['origin'] or None, b['status'],
                   b['expected'] or None, b['arrival'] or None, b['listed_slabs'],
                   f"=COUNTIF({R('C')},A{i})", f"=SUMIF({R('C')},A{i},{R('K')})",
                   ', '.join(sorted(locs_by_bundle[b['id']])) or None, b['photos'],
                   b['primary_image_url'], '\n'.join(b['image_urls']) or None])
        bl.cell(i, 17).number_format = '#,##0.0'
    finish(bl, wrap=(18, 21))
    nb = len(bundles) + 1
    BB = lambda col: f"Bundles!${col}$2:${col}${nb}"

    # ---- Inventory Brief (one row per unique material)
    mats = OrderedDict()
    for b in sorted(bundles, key=lambda x: x['material'].lower()):
        mats.setdefault(b['material'].lower(), []).append(b)
    br = sheet('Inventory Brief', ['Material', 'Material Type', 'Color', 'Finishes', 'Thicknesses',
                                   'Classification', 'Origin', 'Bundles On Hand', 'Slabs On Hand',
                                   'Sq Ft On Hand', 'Bundles Incoming', 'Slabs Incoming', 'Next Arrival',
                                   'Locations', 'Block Codes', 'Typical Slab Size (in)', 'Sample Image URL'],
               [28, 15, 10, 16, 12, 13, 9, 10, 10, 12, 10, 10, 12, 26, 30, 16, 52], first=True)
    uniq = lambda xs: ', '.join(sorted({x for x in xs if x}, key=str.lower))
    for i, (k, bs) in enumerate(mats.items(), start=2):
        name = bs[0]['material']
        ms = [s for s in slabs if s['material'].lower() == k]
        sizes = defaultdict(int)
        for s in ms:
            if s['L'] and s['H']: sizes[f"{s['L']:g} x {s['H']:g}"] += 1
        exp = sorted({b['expected'] for b in bs if b['status'] != 'In stock' and b['expected']},
                     key=lambda d: datetime.datetime.strptime(d, '%m/%d/%Y') if re.match(r'\d+/\d+/\d{4}$', d) else datetime.datetime.max)
        sample_img = next((b['primary_image_url'] for b in bs if b['primary_image_url']), None)
        br.append([name, uniq(b['type'] for b in bs), uniq(b['color'] for b in bs), uniq(b['finish'] for b in bs),
                   uniq(b['thickness'] for b in bs), uniq(b['cls'] for b in bs), uniq(b['origin'] for b in bs),
                   f'=COUNTIFS({BB("B")},A{i},{BB("L")},"In stock")',
                   f'=SUMIFS({BB("P")},{BB("B")},A{i},{BB("L")},"In stock")',
                   f'=SUMIFS({BB("Q")},{BB("B")},A{i},{BB("L")},"In stock")',
                   f'=COUNTIFS({BB("B")},A{i},{BB("L")},"<>In stock")',
                   f'=SUMIFS({BB("P")},{BB("B")},A{i},{BB("L")},"<>In stock")',
                   exp[0] if exp else None, uniq(s['loc'] for s in ms), uniq(b['block'] for b in bs),
                   max(sizes, key=sizes.get) if sizes else None, sample_img])
        br.cell(i, 10).number_format = '#,##0.0'
    nm = len(mats) + 1
    br.append([]); t = nm + 2
    br.cell(t, 1, 'TOTAL').font = F(bold=True)
    for col in 'HIJKL':
        c = br[f'{col}{t}']; c.value = f'=SUM({col}2:{col}{nm})'; c.font = F(bold=True)
    br[f'J{t}'].number_format = '#,##0.0'
    finish(br, wrap=(4, 14, 15))
    br.cell(t, 1).font = F(bold=True)
    for col in 'HIJKL': br[f'{col}{t}'].font = F(bold=True)

    # ---- Locations
    lc = sheet('Locations', ['Location', 'Slabs On Hand', 'Slabs Incoming', 'Total Slabs Assigned',
                             'Bundles With Slabs Here', 'Est. Slots In Use (on hand)', 'Est. Slots Incl. Incoming',
                             'Avg Slabs per Slot', 'Sq Ft On Hand', 'Materials Stored', 'Bundle Tags Recorded'],
               [18, 12, 12, 12, 13, 14, 14, 11, 13, 60, 40])
    by_loc = defaultdict(list)
    for s in slabs: by_loc[s['loc'] or '(not assigned)'].append(s)
    order = sorted(by_loc, key=lambda x: (x == '(not assigned)', -len(by_loc[x])))
    for i, L in enumerate(order, start=2):
        ss = by_loc[L]
        on = {s['bundle'] for s in ss if s['status'] == 'In stock'}
        allb = {s['bundle'] for s in ss}
        tags = sorted({s['tag'] for s in ss if s['tag']})
        lc.append([L, f'=COUNTIFS({R("H")},A{i},{R("O")},"In stock")',
                   f'=COUNTIFS({R("H")},A{i},{R("O")},"<>In stock")', f'=B{i}+C{i}', len(allb), len(on), len(allb),
                   f'=IF(F{i}=0,"",ROUND(B{i}/F{i},1))', f'=SUMIFS({R("K")},{R("H")},A{i},{R("O")},"In stock")',
                   uniq(s['material'] for s in ss), ', '.join(tags) or None])
        lc.cell(i, 9).number_format = '#,##0.0'
    k = len(order) + 1; t = k + 2
    lc.cell(t, 1, 'TOTAL')
    for col in 'BCDFG':
        lc[f'{col}{t}'] = f'=SUM({col}2:{col}{k})'
    lc[f'I{t}'] = f'=SUM(I2:I{k})'; lc[f'I{t}'].number_format = '#,##0.0'
    finish(lc, wrap=(10, 11))
    for col in 'ABCDFGI': lc[f'{col}{t}'].font = F(bold=True)
    notes = [
        'How to read this tab',
        '- Location = the yard name SlabWare stores on each slab (Localizacao). The public portal exposes no rack, row or slot code.',
        '- Slots are therefore estimated: one A-frame/rack slot per bundle (or part of a bundle) sitting at that yard. '
        'A bundle whose slabs are split across two yards counts once in each.',
        '- "Incoming" slabs belong to coming-soon bundles: they are already assigned to a yard but may not be there yet.',
        '- "(not assigned)" = slabs with a blank location in SlabWare.',
    ]
    for j, line in enumerate(notes):
        c = lc.cell(t + 2 + j, 1, line); c.font = F(bold=(j == 0), italic=(j > 0))

    # ---- About
    bundles_with_images = sum(1 for b in bundles if b['image_urls'])
    total_image_urls = sum(len(b['image_urls']) for b in bundles)
    ab = wb.create_sheet('About')
    ab.column_dimensions['A'].width = 34; ab.column_dimensions['B'].width = 90
    rows = [('Portal', 'https://' + host + '/FullInventory.aspx'),
            ('Captured', raw.get('captured_at', '')),
            ('Bundles captured', len(bundles)), ('Slabs captured', len(slabs)),
            ('Unique materials', len(mats)),
            ('Bundles with images', f'{bundles_with_images} of {len(bundles)} ({total_image_urls} unique image URLs)'),
            ('Source', 'Public SlabWare endpoints FullInventory.aspx/ObterListaBundles (list) and '
                       '/DetalheBundleNovo (per-bundle slab detail). No login used.'),
            ('Image URLs', 'Resolved from d.Bundle.fotoPrincipal, d.Bundle.fotos[], and chapas[].Foto against '
                           'https://<host>/backendGranite/cadastros/bundles/fotos/<BundleID>/<filename>. '
                           'Generic /images/ placeholder paths are excluded.'),
            ('Slab Code', 'Built as <Block Code>-<Slab #>; when a bundle has no block code it is B<Bundle ID>-<Slab #>. '
                          'Slab ID is SlabWare\'s internal id and is unique.'),
            ('Sq Ft', 'Length x Height / 144 from the slab dimensions (matches SlabWare\'s own figure).'),
            ('On Hold', 'Slab flagged as reserved in SlabWare. The name of whoever placed the hold is public on the '
                        'portal but deliberately stripped and not copied here.'),
            ('Not included', 'Prices (hidden behind login) and the Products catalog (ListProducts.aspx), which is '
                             'separate from slab inventory and disabled on some portals.')]
    for i, (a, b) in enumerate(rows, 1):
        ab.cell(i, 1, a).font = F(bold=True); ab.cell(i, 2, b).font = F()
        ab.cell(i, 2).alignment = Alignment(wrap_text=True, vertical='top')
    wb.move_sheet('Inventory Brief', offset=-wb.index(wb['Inventory Brief']))
    wb.save(out)
    print(f'wrote {out}: {len(mats)} materials, {len(bundles)} bundles ({bundles_with_images} with images, '
          f'{total_image_urls} image URLs), {len(slabs)} slabs, {len(order)} locations', file=sys.stderr)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('portal', nargs='?', help='portal name or URL, e.g. vsisurfaces or https://vsisurfaces.slabware.com')
    ap.add_argument('--from-json', help='build from a raw JSON capture instead of fetching')
    ap.add_argument('--out', help='output .xlsx path')
    ap.add_argument('--save-json', help='also save the raw capture here (default <name>_raw.json)')
    ap.add_argument('--onboarding-json', action='store_true',
                    help='print privacy-filtered onboarding rows and count checks as JSON')
    ap.add_argument('--workers', type=int, default=6)
    ap.add_argument('--browser-snippet', action='store_true', help='print the DevTools console fallback and exit')
    a = ap.parse_args()
    if a.browser_snippet:
        print(BROWSER_SNIPPET); return
    if a.from_json:
        raw = json.load(open(a.from_json, encoding='utf-8'))
    elif a.portal:
        host = norm_host(a.portal)
        print('fetching', host, file=sys.stderr)
        raw = fetch(host, a.workers)
        if a.onboarding_json:
            print(json.dumps(onboarding_payload(raw), ensure_ascii=False))
            return
        path = a.save_json or host.split('.')[0] + '_raw.json'
        json.dump(raw, open(path, 'w', encoding='utf-8'))
        print('saved raw capture to', path, file=sys.stderr)
    else:
        ap.error('give a portal or --from-json')
    if a.onboarding_json:
        print(json.dumps(onboarding_payload(raw), ensure_ascii=False))
        return
    out = a.out or raw['host'].split('.')[0] + '_inventory.xlsx'
    build(raw, out)


if __name__ == '__main__':
    main()
