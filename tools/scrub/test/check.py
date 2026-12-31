# Niezależne sprawdzenie plików po czyszczeniu: tylko biblioteka standardowa Pythona (zipfile, zlib, xml).
# Użycie: python3 -I check.py PLIK SŁOWO...   Wynik: JSON.
import sys, io, re, json, zlib, zipfile, posixpath
import xml.dom.minidom

def deep(b, names):
    """Bajty pliku i wszystko, co da się z niego rozpakować (części ZIP, strumienie PDF), także czytane jako UTF-16."""
    out = [b, b.decode('utf-16le', 'ignore').encode('utf8', 'ignore')]
    if b[:2] == b'PK':
        try:
            z = zipfile.ZipFile(io.BytesIO(b))
            for n in z.namelist():
                names.append(n); out += deep(z.read(n), [])
        except Exception:
            pass
    if b[:5] == b'%PDF-':
        for m in re.finditer(rb'stream\r?\n', b):
            e = b.find(b'endstream', m.end())
            try:
                out += deep(zlib.decompress(b[m.end():e]), [])
            except Exception:
                pass
    return out

b = open(sys.argv[1], 'rb').read()
names = []
parts = deep(b, names)
res = {'found': [w for w in sys.argv[2:] if any(w.encode() in p for p in parts) or any(w in n for n in names)], 'names': names}
if b[:2] == b'PK':
    z = zipfile.ZipFile(io.BytesIO(b))
    res['bad'] = z.testzip()
    res['first'] = [z.infolist()[0].filename, z.infolist()[0].compress_type]
    xml_bad, rel_bad, type_bad = [], [], []
    have = set(z.namelist())
    for n in z.namelist():
        if n.endswith('.xml') or n.endswith('.rels'):
            try:
                dom = xml.dom.minidom.parseString(z.read(n))
            except Exception as e:
                xml_bad.append(n + ': ' + str(e)[:80]); continue
            if n.endswith('.rels'):
                base = posixpath.dirname(posixpath.dirname(n))
                for r in dom.getElementsByTagName('Relationship'):
                    if r.getAttribute('TargetMode') == 'External': continue
                    t = r.getAttribute('Target')
                    full = t[1:] if t.startswith('/') else posixpath.normpath(posixpath.join(base, t))
                    if full not in have: rel_bad.append(n + ' -> ' + t)
            if n == '[Content_Types].xml':
                for o in dom.getElementsByTagName('Override'):
                    if o.getAttribute('PartName')[1:] not in have: type_bad.append(o.getAttribute('PartName'))
    res.update({'xml': xml_bad, 'rels': rel_bad, 'types': type_bad})
print(json.dumps(res))
