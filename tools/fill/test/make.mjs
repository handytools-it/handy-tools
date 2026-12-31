// Pisze pliki testowe dla Handy Fill od zera, bez żadnej biblioteki. Osoby, miejsca i kwoty są zmyślone.
// Wiedza o budowie plików: Office Open XML (ECMA-376). Tylko do testów, nie trafia do narzędzia.
import { zip } from '../../scrub/test/make.mjs';
import { png, photo } from '../../slim/test/make.mjs';
export { zip };

const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const r = (t, pr = '') => `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
const p = (...inner) => `<w:p>${inner.join('')}</w:p>`;
const rels = (list) => X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}${type}" Target="${target}"/>`).join('') + '</Relationships>';

/** Wzór z polami w każdym miejscu, o które chodzi: pocięte na kawałki, w tabeli, nagłówku, stopce, przypisach, polu tekstowym. */
export function template({ dotx = false, extra = '' } = {}) {
  const box = '<w:txbxContent>' + p(r('Pole tekstowe: '), r('{{MIEJ'), '<w:proofErr w:type="spellStart"/>', r('SCOWOŚĆ', '<w:b/>'), '<w:proofErr w:type="spellEnd"/>', r('}}')) + '</w:txbxContent>';
  const body = [
    p(r('Umowa nr '), r('{{'), r('NR', '<w:b/>'), '<w:bookmarkStart w:id="1" w:name="x"/><w:bookmarkEnd w:id="1"/>', r('}} z dnia {{DATA}}')),                       // pole w trzech kawałkach, z zakładką w środku
    p(r('Strona: {{ Imię i nazwisko }}, {{MIEJSCOWOŚĆ}}. Termin: {{TERMIN}}, godzina {{GODZINA}}.')),
    '<w:tbl><w:tr><w:tc>' + p(r('Kwota')) + '</w:tc><w:tc>' + p(r('{{KWO'), r('TA}} (rabat {{RABAT}}, cena {{CENA}}, suma {{SUMA}})')) + '</w:tc></w:tr><w:tr><w:tc>' + p(r('Kod')) + '</w:tc><w:tc>' + p(r('{{KOD}} {{TAK}} {{UŁAMEK}} {{WALUTA}}')) + '</w:tc></w:tr></w:tbl>',
    p(r('Opis: {{OPIS}}'), '<w:r><w:footnoteReference w:id="2"/></w:r>', '<w:r><w:endnoteReference w:id="2"/></w:r>'),
    p(r('Długa data: {{DŁUGA DATA}}. Jeszcze raz numer: {{NR}}.')),
    p(r('Tego pola nie ma w arkuszu: {{BRAK}}. A to nie jest zamknięte: {{OTWARTE i dalej tekst.')),
    p(r('Pole rozbite na dwa akapity: {{ROZ')), p(r('BITE}} nie jest wypełniane.')),
    p('<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> MERGEFIELD {{NR}} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>', '<w:del w:id="9" w:author="x"><w:r><w:delText>{{NR}} usunięte</w:delText></w:r></w:del>'),
    p('<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor><wp:docPr id="5" name="Pole"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:txbx>' + box + '</wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice><mc:Fallback><w:pict><v:shape><v:textbox>' + box + '</v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r>', r(' Po polu: {{NR}}')),
    p(r('Znaki & < > "cudzysłów" zostają jak były.')),
    extra,
    '<w:sectPr><w:headerReference w:type="default" r:id="rId1"/><w:footerReference w:type="default" r:id="rId2"/><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>'
  ].join('');
  const note = (tag, one, text) => X + `<w:${tag} ${W}><w:${one} w:type="separator" w:id="0">${p('<w:r><w:separator/></w:r>')}</w:${one}><w:${one} w:id="2">${p(r(text))}</w:${one}></w:${tag}>`;
  const main = dotx ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
  return zip([
    ['[Content_Types].xml', X + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="${main}"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/><Override PartName="/word/endnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.endnotes+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`],
    ['_rels/.rels', X + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/document.xml', X + `<w:document ${W}><w:body>${body}</w:body></w:document>`, { late: true }],
    ['word/_rels/document.xml.rels', rels([['rId1', 'header', 'header1.xml'], ['rId2', 'footer', 'footer1.xml'], ['rId3', 'footnotes', 'footnotes.xml'], ['rId4', 'endnotes', 'endnotes.xml'], ['rId5', 'styles', 'styles.xml'], ['rId6', 'image', 'media/image1.png']])],
    ['word/header1.xml', X + `<w:hdr ${W}>${p(r('Nagłówek: umowa '), r('{{N'), r('R}}'))}</w:hdr>`],
    ['word/footer1.xml', X + `<w:ftr ${W}>${p(r('Stopka: {{ Imię i nazwisko }}'))}</w:ftr>`],
    ['word/footnotes.xml', note('footnotes', 'footnote', 'Przypis dolny: {{MIEJSCOWOŚĆ}}')],
    ['word/endnotes.xml', note('endnotes', 'endnote', 'Przypis końcowy: {{KOD}}')],
    ['word/styles.xml', X + `<w:styles ${W}><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal {{NR}}"/></w:style></w:styles>`],
    ['word/media/image1.png', png(60, 40, photo(60, 40)), { store: true }]
  ]);
}

/* ---- arkusz ---- */
const S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const col = (i) => { let s = ''; i++; while (i > 0) { s = String.fromCharCode(65 + (i - 1) % 26) + s; i = Math.floor((i - 1) / 26); } return s; };
/** Skoroszyt z każdym rodzajem komórki, o który chodzi. `d1904`: liczenie dat od 1904 roku (stare pliki z Maca). */
export function workbook({ d1904 = false, rows = 0 } = {}) {
  const strings = ['Nr', 'Imię i nazwisko', 'Miejscowość', 'Data', 'Termin', 'Długa data', 'Godzina', 'Kwota', 'Rabat', 'Cena', 'Suma', 'Ułamek', 'Kod', 'Tak', 'Opis', 'Pusta formuła', 'Waluta', '00123', 'Bożydar Źrebak', '0007', 'Inna kolumna', 'wartość z innego arkusza', 'Sekret', 'ukryta wartość', 'Trzecia Osoba'];
  const si = strings.map((t) => `<si><t xml:space="preserve">${esc(t)}</t></si>`);
  si.push('<si><r><rPr><b/></rPr><t xml:space="preserve">Żaneta </t></r><r><t>Ćwikła</t></r><rPh sb="0" eb="1"><t>FONETYKA</t></rPh></si>');      // tekst w dwóch kawałkach i zapis fonetyczny, którego nie wolno doliczyć
  const RICH = strings.length, sidx = (t) => strings.indexOf(t);
  const off = d1904 ? -1462 : 0;
  // style: 0 ogólny, 1 data systemowa (14), 2 yyyy-mm-dd hh:mm, 3 d mmmm yyyy, 4 h:mm, 5 #,##0.00, 6 0%, 7 0.00 "zł", 8 #,##0.00 [$zł-415], 9 tekst
  const styles = X + `<styleSheet ${S}><numFmts count="5"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd\\ hh:mm"/><numFmt numFmtId="165" formatCode="d\\ mmmm\\ yyyy"/><numFmt numFmtId="166" formatCode="h:mm"/><numFmt numFmtId="167" formatCode="0.00\\ &quot;zł&quot;"/><numFmt numFmtId="168" formatCode="#,##0.00\\ [$zł-415]"/></numFmts><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="10"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/><xf numFmtId="4"/><xf numFmtId="9"/><xf numFmtId="167"/><xf numFmtId="168"/><xf numFmtId="49"/></cellXfs><` + `/styleSheet>`;
  const c = (ci, ri, body, at = '') => `<c r="${col(ci)}${ri}"${at}>${body}</c>`;
  const head = [...strings.slice(0, 17).map((t, i) => c(i, 1, `<v>${i}</v>`, ' t="s"')), c(17, 1, '<v>0</v>', ' t="s"'), '', c(19, 1, '', ' s="5"')].join('');
  const person = (ri, name, o) => `<row r="${ri}">` + [
    c(0, ri, `<v>${o.nr}</v>`), c(1, ri, `<v>${name}</v>`, ' t="s"'), c(2, ri, `<is><t>${esc(o.city)}</t></is>`, ' t="inlineStr"'),
    c(3, ri, `<v>${46100 + off + o.day}</v>`, ' s="1"'), c(4, ri, `<v>${46100.75 + off + o.day}</v>`, ' s="2"'), c(5, ri, `<v>${46100 + off + o.day}</v>`, ' s="3"'), c(6, ri, '<v>0.3125</v>', ' s="4"'),
    c(7, ri, `<v>${o.sum}</v>`, ' s="5"'), c(8, ri, '<v>0.125</v>', ' s="6"'), c(9, ri, '<v>99.9</v>', ' s="7"'), c(10, ri, `<f>H${ri}*2</f><v>${o.sum * 2}</v>`),
    c(11, ri, '<v>0.30000000000000004</v>'), c(12, ri, `<v>${sidx(o.code)}</v>`, ' t="s" s="9"'), c(13, ri, '<v>1</v>', ' t="b"'),
    c(14, ri, `<f>"x"</f><v>${esc(o.note)}</v>`, ' t="str"'), c(15, ri, '<f>ZZ99</f>'), c(16, ri, '<v>15</v>', ' s="8"'), c(17, ri, `<v>${o.nr + 100}</v>`), c(18, ri, '<is><t>bez nagłówka</t></is>', ' t="inlineStr"')
  ].join('') + '</row>';
  let data = person(2, RICH, { nr: 7, city: 'Łódź & Zgierz <centrum>', day: 0, sum: 1234.5, code: '00123', note: 'Linia 1_x000D_\nLinia 2' })
    + person(3, sidx('Bożydar Źrebak'), { nr: 8, city: 'Żyrardów', day: 1, sum: 12345678901, code: '0007', note: 'Zwykły opis' })
    + '<row r="4"></row>'
    + `<row r="5"><c r="A5"><v>9</v></c><c r="B5" t="s"><v>${sidx('Trzecia Osoba')}</v></c></row>`;
  for (let i = 0; i < rows; i++) data += `<row r="${6 + i}"><c r="A${6 + i}"><v>${100 + i}</v></c><c r="B${6 + i}" t="inlineStr"><is><t>Osoba ${i}</t></is></c></row>`;
  const sheet = (inner) => X + `<worksheet ${S}><sheetData>${inner}</sheetData></worksheet>`;
  return zip([
    ['[Content_Types].xml', X + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>'],
    ['_rels/.rels', X + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', X + `<workbook ${S}><workbookPr${d1904 ? ' date1904="1"' : ''}/><sheets><sheet name="Ukryty" sheetId="3" state="hidden" r:id="rId3"/><sheet name="Umowy" sheetId="1" r:id="rId1"/><sheet name="Inne dane" sheetId="2" r:id="rId2"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', rels([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'worksheet', '/xl/worksheets/sheet2.xml'], ['rId3', 'worksheet', 'worksheets/sheet3.xml'], ['rId4', 'styles', 'styles.xml'], ['rId5', 'sharedStrings', 'sharedStrings.xml']])],
    ['xl/styles.xml', styles],
    ['xl/sharedStrings.xml', X + `<sst ${S}>${si.join('')}</sst>`, { late: true }],
    ['xl/worksheets/sheet1.xml', sheet(`<row r="1">${head}</row>${data}`), { late: true }],
    ['xl/worksheets/sheet2.xml', sheet(`<row><c t="s"><v>0</v></c><c t="s"><v>${sidx('Inna kolumna')}</v></c></row><row><c><v>55</v></c><c t="s"><v>${sidx('wartość z innego arkusza')}</v></c></row>`)],      // komórki bez adresów
    ['xl/worksheets/sheet3.xml', sheet(`<row r="1"><c r="A1" t="s"><v>${sidx('Sekret')}</v></c></row><row r="2"><c r="A2" t="s"><v>${sidx('ukryta wartość')}</v></c></row>`)]
  ]);
}
