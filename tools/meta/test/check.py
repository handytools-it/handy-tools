# Independent metadata and file-structure verifier for Handy Meta tests.
# Uses only the Python standard library (zipfile, zlib, struct, hashlib, xml).
# Usage: python3 -I check.py FILE
import sys, io, json, struct, zlib, hashlib, zipfile, posixpath
import xml.etree.ElementTree as ET
import xml.dom.minidom as minidom

def sha(b):
    return hashlib.sha256(b).hexdigest()

def parse_xmp(xml_bytes):
    text = xml_bytes.decode('utf-8', 'strict')
    # Strip xpacket PIs if needed; ElementTree handles PIs directly
    root = ET.fromstring(text)
    out = {'ok': True, 'props': {}}
    def walk(el, prefix=''):
        for k, v in el.attrib.items():
            if k.endswith('}about') or k.endswith('}parseType') or k.endswith('}lang'):
                continue
            key = (prefix + '/' + k) if prefix else k
            out['props'][key] = v
        kids = list(el)
        if not kids:
            txt = (el.text or '').strip()
            if txt and prefix:
                out['props'][prefix] = txt
        else:
            # Handle RDF Alt/Seq/Bag
            if len(kids) == 1 and kids[0].tag.endswith(('}Alt', '}Seq', '}Bag')):
                lis = [li for li in kids[0] if li.tag.endswith('}li')]
                if all(len(list(li)) == 0 and not any(not a.endswith('}lang') for a in li.attrib) for li in lis):
                    out['props'][prefix] = [li.text or '' for li in lis]
                    return
            for ch in kids:
                nxt = (prefix + '/' + ch.tag) if prefix else ch.tag
                walk(ch, nxt)
    for desc in root.iter('{http://www.w3.org/1999/02/22-rdf-syntax-ns#}Description'):
        walk(desc, '')
    for k, v in root.attrib.items():
        if k.endswith('}xmptk'):
            out['props']['xmptk'] = v
    return out

def parse_exif(tiff):
    if len(tiff) < 8:
        return {'error': 'short'}
    if tiff[:2] == b'II':
        bo = '<'
    elif tiff[:2] == b'MM':
        bo = '>'
    else:
        return {'error': 'byteorder'}
    magic, ifd0 = struct.unpack(bo + 'HI', tiff[2:8])
    if magic != 42:
        return {'error': 'magic'}
    sizes = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8}
    out = {'bo': tiff[:2].decode('ascii'), 'len': len(tiff), 'ifds': {}, 'makernote': None}
    seen = set()

    def read_ifd(name, off):
        if not off or off in seen or off + 2 > len(tiff):
            return None
        seen.add(off)
        cnt = struct.unpack(bo + 'H', tiff[off:off + 2])[0]
        tags = {}
        for i in range(cnt):
            eo = off + 2 + i * 12
            if eo + 12 > len(tiff):
                break
            tag, typ, n = struct.unpack(bo + 'HHI', tiff[eo:eo + 8])
            sz = sizes.get(typ, 0)
            total = sz * n
            pos = eo + 8 if total <= 4 else struct.unpack(bo + 'I', tiff[eo + 8:eo + 12])[0]
            raw = tiff[pos:pos + total] if sz and pos + total <= len(tiff) else b''
            tkey = f'0x{tag:04X}'
            if name == 'Exif' and tag == 0x927C:
                out['makernote'] = {'offset': pos, 'len': total, 'sha256': sha(raw)}
            if typ == 2:
                val = raw.split(b'\x00', 1)[0].decode('utf-8', 'replace')
            elif typ == 5 and n >= 1:
                rats = [struct.unpack(bo + 'II', raw[k * 8:k * 8 + 8]) for k in range(n)]
                val = [[a, b] for a, b in rats]
            elif typ == 10 and n >= 1:
                rats = [struct.unpack(bo + 'ii', raw[k * 8:k * 8 + 8]) for k in range(n)]
                val = [[a, b] for a, b in rats]
            elif typ == 3 and n >= 1:
                val = list(struct.unpack(bo + f'{n}H', raw))
            elif typ == 4 and n >= 1:
                val = list(struct.unpack(bo + f'{n}I', raw))
            elif typ == 1 and n >= 1:
                if name == 'IFD0' and 0x9C9B <= tag <= 0x9C9F:
                    val = raw.decode('utf-16le', 'replace').rstrip('\x00')
                else:
                    val = list(raw)
            elif name == 'Exif' and tag == 0x9286 and len(raw) > 8:
                if raw[:8] == b'ASCII\x00\x00\x00':
                    val = raw[8:].rstrip(b'\x00').decode('utf-8', 'replace')
                elif raw[:8] == b'UNICODE\x00':
                    val = raw[8:].decode('utf-16le' if bo == '<' else 'utf-16be', 'replace').rstrip('\x00')
                else:
                    val = raw[8:].decode('utf-8', 'replace')
            else:
                val = {'type': typ, 'len': total, 'sha256': sha(raw)}
            tags[tkey] = val
        nxt = struct.unpack(bo + 'I', tiff[off + 2 + cnt * 12:off + 6 + cnt * 12])[0] if off + 6 + cnt * 12 <= len(tiff) else 0
        out['ifds'][name] = tags
        return tags, nxt

    res0 = read_ifd('IFD0', ifd0)
    if res0:
        t0, nxt0 = res0
        if '0x8769' in t0:
            re_exif = read_ifd('Exif', t0['0x8769'][0])
            if re_exif and '0xA005' in re_exif[0]:
                read_ifd('Interop', re_exif[0]['0xA005'][0])
        if '0x8825' in t0:
            read_ifd('GPS', t0['0x8825'][0])
        if nxt0:
            read_ifd('IFD1', nxt0)
    return out

def parse_iptc(body):
    at = 0
    datasets = {}
    while at + 12 <= len(body) and body[at:at + 4] == b'8BIM':
        rid = struct.unpack('>H', body[at + 4:at + 6])[0]
        nl = body[at + 6]
        p = at + 7 + nl + ((nl + 1) & 1)
        length = struct.unpack('>I', body[p:p + 4])[0]
        data = body[p + 4:p + 4 + length]
        if rid == 0x0404:
            q = 0
            while q + 5 <= len(data) and data[q] == 0x1C:
                rec, ds, dl = data[q + 1], data[q + 2], struct.unpack('>H', data[q + 3:q + 5])[0]
                val = data[q + 5:q + 5 + dl].decode('utf-8', 'replace')
                key = f'{rec}:{ds}'
                datasets.setdefault(key, []).append(val)
                q += 5 + dl
        at = p + 4 + length + (length & 1)
    return datasets

def check_jpeg(b):
    assert b[:2] == b'\xff\xd8', 'not jpeg'
    at = 2
    res = {'kind': 'jpeg', 'exif': None, 'xmp': None, 'iptc': None, 'comments': [], 'icc_sha': None, 'scan_sha': None}
    icc = []
    while at + 4 <= len(b) and b[at] == 0xFF:
        m = b[at + 1]
        if m == 0xDA:
            res['scan_sha'] = sha(b[at:])
            break
        ln = struct.unpack('>H', b[at + 2:at + 4])[0]
        body = b[at + 4:at + 2 + ln]
        if m == 0xE1 and body.startswith(b'Exif\x00\x00'):
            res['exif'] = parse_exif(body[6:])
        elif m == 0xE1 and body.startswith(b'http://ns.adobe.com/xap/1.0/\x00'):
            res['xmp'] = parse_xmp(body[29:])
        elif m == 0xED and body.startswith(b'Photoshop 3.0\x00'):
            res['iptc'] = parse_iptc(body[14:])
        elif m == 0xFE:
            res['comments'].append(body.decode('utf-8', 'replace'))
        elif m == 0xE2 and body.startswith(b'ICC_PROFILE\x00'):
            icc.append(body)
        at += 2 + ln
    if icc:
        res['icc_sha'] = sha(b''.join(icc))
    return res

def check_png(b):
    assert b[:8] == b'\x89PNG\r\n\x1a\n', 'not png'
    at = 8
    res = {'kind': 'png', 'crc_bad': [], 'texts': {}, 'xmp': None, 'exif': None, 'time': None, 'idat_sha': None, 'chunks': []}
    idats = []
    while at + 12 <= len(b):
        ln = struct.unpack('>I', b[at:at + 4])[0]
        ct = b[at + 4:at + 8].decode('latin1')
        data = b[at + 8:at + 8 + ln]
        crc_got = struct.unpack('>I', b[at + 8 + ln:at + 12 + ln])[0]
        crc_exp = zlib.crc32(b[at + 4:at + 8 + ln]) & 0xFFFFFFFF
        if crc_got != crc_exp:
            res['crc_bad'].append(ct)
        res['chunks'].append(ct)
        if ct == 'IDAT':
            idats.append(data)
        elif ct == 'tEXt':
            k, v = data.split(b'\x00', 1)
            res['texts'][k.decode('latin1')] = v.decode('latin1')
        elif ct == 'zTXt':
            k, rest = data.split(b'\x00', 1)
            res['texts'][k.decode('latin1')] = zlib.decompress(rest[1:]).decode('latin1')
        elif ct == 'iTXt':
            z1 = data.index(0)
            k = data[:z1].decode('latin1')
            comp = data[z1 + 1]
            z2 = data.index(0, z1 + 3)
            z3 = data.index(0, z2 + 1)
            raw = data[z3 + 1:]
            txt = (zlib.decompress(raw) if comp == 1 else raw).decode('utf-8')
            if k == 'XML:com.adobe.xmp':
                res['xmp'] = parse_xmp(txt.encode('utf-8'))
            else:
                res['texts'][k] = txt
        elif ct == 'eXIf':
            res['exif'] = parse_exif(data)
        elif ct == 'tIME' and ln == 7:
            y, mo, d, h, mi, s = struct.unpack('>HBBBBB', data)
            res['time'] = f'{y:04d}-{mo:02d}-{d:02d} {h:02d}:{mi:02d}:{s:02d}Z'
        at += 12 + ln
        if ct == 'IEND':
            break
    res['idat_sha'] = sha(b''.join(idats))
    return res

def check_webp(b):
    assert b[:4] == b'RIFF' and b[8:12] == b'WEBP', 'not webp'
    riff_len = struct.unpack('<I', b[4:8])[0]
    at = 12
    end = min(len(b), 8 + riff_len)
    res = {'kind': 'webp', 'riff_ok': riff_len == len(b) - 8, 'chunks': [], 'vp8x_flags': None, 'exif': None, 'xmp': None, 'vp_sha': None}
    while at + 8 <= end:
        ct = b[at:at + 4].decode('latin1')
        ln = struct.unpack('<I', b[at + 4:at + 8])[0]
        data = b[at + 8:at + 8 + ln]
        res['chunks'].append(ct)
        if ct == 'VP8X' and ln >= 1:
            res['vp8x_flags'] = data[0]
        elif ct in ('VP8 ', 'VP8L'):
            res['vp_sha'] = sha(data)
        elif ct == 'EXIF':
            res['exif'] = parse_exif(data[6:] if data.startswith(b'Exif\x00\x00') else data)
        elif ct == 'XMP ':
            res['xmp'] = parse_xmp(data)
        at += 8 + ln + (ln & 1)
    return res

def check_zip(b):
    z = zipfile.ZipFile(io.BytesIO(b))
    res = {
        'kind': 'zip', 'bad': z.testzip(),
        'first': [z.infolist()[0].filename, z.infolist()[0].compress_type],
        'xml_bad': [], 'rels_bad': [], 'types_bad': [],
        'core': {}, 'app': {}, 'custom': {}, 'odf': {}, 'odf_user': {}, 'odf_stat': {},
        'hashes': {}
    }
    have = set(z.namelist())
    for n in z.namelist():
        raw = z.read(n)
        res['hashes'][n] = sha(raw)
        if n.endswith('.xml') or n.endswith('.rels'):
            try:
                dom = minidom.parseString(raw)
            except Exception as e:
                res['xml_bad'].append(n + ': ' + str(e)[:100])
                continue
            if n.endswith('.rels'):
                base = posixpath.dirname(posixpath.dirname(n))
                for r in dom.getElementsByTagName('Relationship'):
                    if r.getAttribute('TargetMode') == 'External':
                        continue
                    t = r.getAttribute('Target')
                    full = t[1:] if t.startswith('/') else posixpath.normpath(posixpath.join(base, t))
                    if full not in have:
                        res['rels_bad'].append(n + ' -> ' + t)
            if n == '[Content_Types].xml':
                for o in dom.getElementsByTagName('Override'):
                    if o.getAttribute('PartName')[1:] not in have:
                        res['types_bad'].append(o.getAttribute('PartName'))
    if 'docProps/core.xml' in have:
        r = ET.fromstring(z.read('docProps/core.xml'))
        for ch in r:
            res['core'][ch.tag.split('}')[-1]] = ch.text or ''
    if 'docProps/app.xml' in have:
        r = ET.fromstring(z.read('docProps/app.xml'))
        for ch in r:
            if not list(ch):
                res['app'][ch.tag.split('}')[-1]] = ch.text or ''
    if 'docProps/custom.xml' in have:
        r = ET.fromstring(z.read('docProps/custom.xml'))
        for p in r:
            if p.tag.endswith('property'):
                nm = p.attrib.get('name', '')
                ch = list(p)[0] if list(p) else None
                res['custom'][nm] = {'type': ch.tag.split('}')[-1] if ch is not None else '', 'val': (ch.text or '') if ch is not None else ''}
    if 'meta.xml' in have:
        r = ET.fromstring(z.read('meta.xml'))
        for m in r.iter('{urn:oasis:names:tc:opendocument:xmlns:office:1.0}meta'):
            for ch in m:
                ln = ch.tag.split('}')[-1]
                if ln == 'user-defined':
                    nm = ch.attrib.get('{urn:oasis:names:tc:opendocument:xmlns:meta:1.0}name', '')
                    vt = ch.attrib.get('{urn:oasis:names:tc:opendocument:xmlns:meta:1.0}value-type', 'string')
                    res['odf_user'][nm] = {'type': vt, 'val': ch.text or ''}
                elif ln == 'keyword':
                    res['odf'].setdefault('keywords', []).append(ch.text or '')
                elif ln == 'template':
                    res['odf']['template'] = ch.attrib.get('{http://www.w3.org/1999/xlink}href', '')
                elif ln == 'document-statistic':
                    for k, v in ch.attrib.items():
                        res['odf_stat'][k.split('}')[-1]] = v
                else:
                    res['odf'][ln] = ch.text or ''
    return res

def check_pdf(b):
    # Extract catalog XMP stream if present (uncompressed)
    res = {'kind': 'pdf', 'xmp': None}
    a = b.find(b'<x:xmpmeta')
    if a >= 0:
        e = b.find(b'</x:xmpmeta>', a)
        if e >= 0:
            res['xmp'] = parse_xmp(b[a:e + 12])
    return res

b = open(sys.argv[1], 'rb').read()
if b[:2] == b'\xff\xd8':
    out = check_jpeg(b)
elif b[:8] == b'\x89PNG\r\n\x1a\n':
    out = check_png(b)
elif b[:4] == b'RIFF' and b[8:12] == b'WEBP':
    out = check_webp(b)
elif b[:2] == b'PK':
    out = check_zip(b)
elif b[:5] == b'%PDF-':
    out = check_pdf(b)
else:
    out = {'kind': 'unknown'}
print(json.dumps(out, ensure_ascii=False))
