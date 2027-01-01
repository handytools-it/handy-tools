// Pisze od zera mały formularz PDF: pole zwykłe, wielowierszowe, w kratkach (11 znaków), zaznaczenie, wybór jednego z dwóch, lista, pole tylko z limitem i miejsce na podpis.
// Pola tekstowe celowo nie mają zapisanego wyglądu, tak jak w wielu prawdziwych formularzach.
export function form({ fields = true, options = ['Łódź', 'Gdynia', 'Kraków'] } = {}) {
  const o = [], add = (s) => { o.push(s); return o.length; }, str = (s) => '<FEFF' + Buffer.from(s, 'utf16le').swap16().toString('hex') + '>';
  const stream = (dict, s) => `<< ${dict} /Length ${Buffer.byteLength(s, 'latin1')} >>\nstream\n${s}\nendstream`;
  const cat = add(''), pages = add(''), page = add(''), helv = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'), body = add(stream('', 'BT /F1 18 Tf 60 780 Td (Karta zgloszenia) Tj 0 -50 Td /F1 11 Tf (Osoba) Tj 0 -40 Td (Uwagi) Tj 0 -90 Td (Numer) Tj 0 -40 Td (Zgoda) Tj 0 -40 Td (Tryb: rano / wieczor) Tj 0 -40 Td (Miasto) Tj ET'));
  const on = add(stream('/Type /XObject /Subtype /Form /BBox [0 0 14 14]', '1 w 0 0 14 14 re S 2 2 m 12 12 l 2 12 m 12 2 l S')), off = add(stream('/Type /XObject /Subtype /Form /BBox [0 0 14 14]', '1 w 0 0 14 14 re S'));
  const w = [], field = (rect, s) => { const n = add(`<< /Type /Annot /Subtype /Widget /P ${page} 0 R /F 4 /Rect [${rect.join(' ')}] ${s} >>`); w.push(n); return n; }; const roots = [];
  if (fields) {
    roots.push(field([170, 722, 500, 742], `/FT /Tx /T ${str('Imię i nazwisko')} /DA (/Helv 0 Tf 0 g)`)); roots.push(field([170, 620, 500, 700], `/FT /Tx /Ff 4096 /T (Uwagi) /DA (/Helv 10 Tf 0 g)`)); roots.push(field([170, 590, 390, 612], `/FT /Tx /Ff 16777216 /MaxLen 11 /T (Numer) /DA (/Helv 11 Tf 0 g)`));
    const ap = (y) => `/AP << /N << /${y} ${on} 0 R /Off ${off} 0 R >> >> /AS /Off`; roots.push(field([170, 552, 184, 566], `/FT /Btn /T (Zgoda) /V /Off ${ap('Tak')}`));
    const parent = add(''); const a = field([170, 512, 184, 526], `/Parent ${parent} 0 R ${ap('Rano')}`), b = field([230, 512, 244, 526], `/Parent ${parent} 0 R ${ap('Wieczorem')}`); o[parent - 1] = `<< /FT /Btn /Ff 49152 /T (Tryb) /V /Off /Kids [${a} 0 R ${b} 0 R] >>`; roots.push(parent);
    roots.push(field([170, 470, 400, 490], `/FT /Ch /Ff 131072 /T (Miasto) /Opt [${options.map(str).join(' ')}] /DA (/Helv 11 Tf 0 g)`)); roots.push(field([170, 430, 220, 450], `/FT /Tx /MaxLen 3 /T (Kod) /DA (/Helv 11 Tf 0 g)`)); roots.push(field([300, 400, 500, 440], '/FT /Sig /T (Podpis)'));
  }
  const box = add(`<< /Fields [${roots.map((r) => r + ' 0 R').join(' ')}] /DR << /Font << /Helv ${helv} 0 R >> >> /DA (/Helv 0 Tf 0 g) >>`);
  o[cat - 1] = `<< /Type /Catalog /Pages ${pages} 0 R ${fields ? `/AcroForm ${box} 0 R` : ''} >>`; o[pages - 1] = `<< /Type /Pages /Kids [${page} 0 R] /Count 1 >>`; o[page - 1] = `<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${helv} 0 R >> >> /Contents ${body} 0 R /Annots [${w.map((n) => n + ' 0 R').join(' ')}] >>`;
  let out = '%PDF-1.7\n%\xE2\xE3\xCF\xD3\n'; const at = []; o.forEach((s, i) => { at.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${s}\nendobj\n`; }); const x = Buffer.byteLength(out, 'latin1');
  return Buffer.from(out + `xref\n0 ${o.length + 1}\n0000000000 65535 f \n${at.map((a) => String(a).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${o.length + 1} /Root ${cat} 0 R >>\nstartxref\n${x}\n%%EOF\n`, 'latin1');
}
