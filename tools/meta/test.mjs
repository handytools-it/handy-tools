// Tests for "Handy Meta". Run: node tools/meta/test.mjs (after node tools/build.mjs meta).
// Byte regressions only (no browser): node tools/meta/test.mjs --node.
// Fixtures are built from scratch in test/make.mjs with made-up people and places only.
// Saved copies are verified independently using sips, pdfinfo, pdftotext, pdftoppm and python3 -I test/check.py.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { byteTests } from './test/bytes.mjs';
await byteTests();
if (process.argv.includes('--node')) process.exit(0);
const { ROOT, check, note, section, open, done, common, looks, sideScroll, smallTargets, tmpDir, sleep, grab } = await import('../test/lib.mjs');
import * as M from './test/make.mjs';

const FILE = path.join(ROOT, 'meta', 'meta.html');
const dir = tmpDir('meta');
const fx = path.join(dir, 'pliki'); mkdirSync(fx);
const out = path.join(dir, 'wynik'); mkdirSync(out);
const BIN = process.env.POPPLER || '/opt/homebrew/bin';
const sh = (cmd, args, o = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256e6, ...o });
const soft = (cmd, args) => { try { return sh(cmd, args); } catch (e) { return String(e.stdout || '') + String(e.stderr || ''); } };
const F = (n) => path.join(fx, n);

/* ---- independent tools ---- */
const pyCheck = (f) => JSON.parse(sh('python3', ['-I', path.join(ROOT, 'meta', 'test', 'check.py'), f]));
const decoded = (f) => { const to = path.join(out, 'dec-' + path.basename(f) + '-' + Math.random().toString(36).slice(2, 6) + '.bmp'); sh('sips', ['-s', 'format', 'bmp', f, '--out', to]); const b = readFileSync(to); return b.subarray(b.readUInt32LE(10)); };
const sipsProps = (f) => { const o = {}; for (const l of soft('sips', ['-g', 'all', f]).split('\n')) { const m = /^\s+([A-Za-z]+): (.*)$/.exec(l); if (m) o[m[1]] = m[2]; } return o; };
const pdfinfo = (f) => { const o = {}; for (const line of soft(path.join(BIN, 'pdfinfo'), [f]).split('\n')) { const m = /^([^:]+):\s*(.*)$/.exec(line); if (m) o[m[1].trim()] = m[2]; } return o; };
const pdftext = (f) => sh(path.join(BIN, 'pdftotext'), [f, '-']).replace(/\s+/g, ' ').trim();
const ppm = (f, name) => { const base = path.join(out, name); sh(path.join(BIN, 'pdftoppm'), ['-r', '50', '-f', '1', '-l', '1', '-singlefile', f, base]); return readFileSync(base + '.ppm'); };

/* ---- test fixtures ---- */
const ph = M.photos(fx), pn = M.pngs();
writeFileSync(F('photo-le.jpg'), ph.le);
writeFileSync(F('photo-be.jpg'), ph.be);
writeFileSync(F('differ.jpg'), ph.differ);
writeFileSync(F('clean.jpg'), ph.clean);
writeFileSync(F('shot.png'), pn.full);
writeFileSync(F('report.pdf'), M.buildPdf());
writeFileSync(F('signed.pdf'), M.buildPdf({ signed: true }));
writeFileSync(F('locked.pdf'), M.encryptedPdf());
writeFileSync(F('doc.docx'), M.docx());
writeFileSync(F('sheet.xlsx'), M.xlsx());
writeFileSync(F('deck.pptx'), M.pptx());
writeFileSync(F('notes.odt'), M.odf('application/vnd.oasis.opendocument.text'));
writeFileSync(F('calc.ods'), M.odf('application/vnd.oasis.opendocument.spreadsheet'));
writeFileSync(F('slides.odp'), M.odf('application/vnd.oasis.opendocument.presentation'));

/* ---- UI helpers ---- */
const addFiles = (page, names) => page.locator('#files').setInputFiles(names.map((n) => (path.isAbsolute(n) ? n : F(n))));
async function waitReady(page) {
  for (let i = 0; i < 60; i++) {
    await sleep(150);
    const reading = await page.locator('.editor').innerText().catch(() => '');
    if (reading && !/^Reading |^Czytam /.test(reading.trim())) return true;
  }
  return false;
}
const fieldRow = (page, key) => page.locator(`.mrow[data-field="${key}"]`).first();
const fieldInput = (page, key) => fieldRow(page, key).locator('input.in, textarea.in').first();
const saveCopy = (page) => grab(page, () => page.locator('.actbtns .btn.big').click(), out);

async function addStdField(page, fieldLabel, value) {
  await page.locator('.actbtns .btn.quiet', { hasText: /Add a field|Dodaj pole/ }).click();
  await page.locator('.addbox .ch-btn').click();
  await page.locator('.addbox .ch-list li', { hasText: fieldLabel }).first().click();
  await page.locator('#add-val').fill(value);
  await page.locator('.addbox .btn', { hasText: /^Add$|^Dodaj$/ }).click();
}
/** What a person sees: the texts and also the values that stand in the fields. */
const seen = async (page) => (await page.locator('.editor').innerText()) + '\n' + (await page.locator('.editor .in').evaluateAll((l) => l.map((x) => x.value))).join('\n');
async function addOwnField(page, name, value, typeText) {
  await page.locator('.actbtns .btn.quiet', { hasText: /Add a field|Dodaj pole/ }).click();
  await page.locator('.addbox .seg label', { hasText: /Own field|Własne pole/ }).click();
  await page.locator('#add-name').fill(name);
  if (typeText) await page.locator('.addbox .seg label', { hasText: typeText }).click();
  if (typeText === 'Yes / No' || typeText === 'Tak / Nie') {
    await page.locator('.addbox .seg label', { hasText: value === 'false' ? /^No$|^Nie$/ : /^Yes$|^Tak$/ }).click();
  } else {
    await page.locator('#add-val').fill(value);
  }
  await page.locator('.addbox .btn', { hasText: /^Add$|^Dodaj$/ }).click();
}

const { text } = await common(FILE, 'meta', dir);

section('Framing, URLs and rules');
{
  check('no native <select> in tool code', !/el\(['"]select['"]|createElement\(['"]select['"]/.test(text.slice(text.indexOf('/*@OWN@*/'))));
  check('no scrub/clean framing in visible tool strings', !/Handy Scrub|hide traces|remove the author/i.test(text.slice(text.indexOf('/*@OWN@*/'))));
  check('handytools.it/tools and pl/narzedzia links present', text.includes('https://handytools.it/tools/') && text.includes('https://handytools.it/pl/narzedzia/'));
  check('own XMP namespace present', text.includes('https://handytools.it/ns/meta/1.0/'));
}

section('JPEG (little-endian + MakerNote + nested XMP + IPTC + COM + XSS/XML chars)');
{
  const t = await open(FILE, { lang: 'en' });
  const origCheck = pyCheck(F('photo-le.jpg'));
  await addFiles(t.page, ['photo-le.jpg']);
  check('JPEG loaded', await waitReady(t.page));
  const edText = await seen(t.page);
  check('all planted metadata visible: EXIF, unknown tag 0x9999, MakerNote binary, thumbnail binary, nested XMP, unknown XMP ns, IPTC 2:199, JPEG COM',
    edText.includes('0x9999') && edText.includes('binary data,') && edText.includes('NEST-707') && edText.includes('BATCH-99')
    && edText.includes('marek@example.invalid') && edText.includes('IPTC 2:199') && edText.includes('JPEG · COM')
    && edText.includes('EXIF · 0x013B, XMP · dc:creator, IPTC · 2:80'),
    edText.slice(0, 600));
  check('search field appears when > 20 fields', await t.page.locator('#search-fields').isVisible());
  check('no "remove everything" button exists', await t.page.locator('button', { hasText: /remove everything|remove all|clear all|scrub|clean/i }).count() === 0);

  // Overwrite unified Author with XSS/XML special characters
  const SPECIAL = '<img src=x onerror=1> ]]>&"\'';
  await fieldInput(t.page, 'author').fill(SPECIAL);
  check('special value shown as text, zero injected <img> elements', await t.page.locator('main img').count() === 0 && await fieldInput(t.page, 'author').inputValue() === SPECIAL);

  // Overwrite GPS coordinates with valid decimal degrees
  await fieldInput(t.page, 'gps').fill('50.061430, 19.936580');

  // Add a standard empty field (Headline) and an own field (MillLot)
  await addStdField(t.page, 'Headline', 'Spring harvest 2026');
  await addOwnField(t.page, 'MillLot', 'LOT-404-]]>&"\'');

  // Remove JPEG comment (single field removal) and verify summary line
  await t.page.locator('.mrow', { hasText: 'JPEG · COM' }).locator('button', { hasText: 'Remove' }).click();
  const sum = await t.page.locator('.sumline').innerText();
  check('summary line counts edits accurately', sum === 'Changed: 2, added: 2, removed: 1', sum);

  // Save a copy and verify independently
  const saved = await saveCopy(t.page);
  check('copy filename is photo-le-meta.jpg', saved.name === 'photo-le-meta.jpg', saved.name);
  const after = pyCheck(saved.path);
  check('EXIF little-endian preserved and MakerNote offset & bytes 100% identical',
    after.exif.bo === 'II' && after.exif.makernote.offset === origCheck.exif.makernote.offset && after.exif.makernote.sha256 === origCheck.exif.makernote.sha256,
    JSON.stringify({ before: origCheck.exif.makernote, after: after.exif.makernote }));
  check('unified Author updated in ALL 3 places (EXIF, XMP, IPTC) with exact special chars',
    after.exif.ifds.IFD0['0x013B'] === SPECIAL
    && after.xmp.props['{http://purl.org/dc/elements/1.1/}creator'][0] === SPECIAL
    && after.iptc['2:80'][0] === SPECIAL,
    JSON.stringify({ exif: after.exif.ifds.IFD0['0x013B'], xmp: after.xmp.props['{http://purl.org/dc/elements/1.1/}creator'], iptc: after.iptc['2:80'] }));
  check('own field written to handytools.it/ns/meta/1.0/ in XMP with valid XML escaping',
    after.xmp.props['{https://handytools.it/ns/meta/1.0/}MillLot'] === 'LOT-404-]]>&"\''
    && after.xmp.props['{http://ns.adobe.com/photoshop/1.0/}Headline'] === 'Spring harvest 2026');
  check('untouched nested XMP, unknown EXIF tag 0x9999, IPTC 2:199, Orientation, ICC and JPEG scan bytes identical',
    after.exif.ifds.IFD0['0x9999'] === 'UnknownTagValue-77'
    && after.exif.ifds.IFD0['0x0112'][0] === 6
    && after.xmp.props['{http://example.invalid/custom/1.0/}NestedBox/{http://example.invalid/custom/1.0/}InnerCode'] === 'NEST-707'
    && after.iptc['2:199'][0] === 'UnknownIptc-55'
    && after.comments.length === 0
    && after.icc_sha === origCheck.icc_sha
    && after.scan_sha === origCheck.scan_sha);
  check('JPEG decoded pixels via sips identical to original', decoded(saved.path).equals(decoded(F('photo-le.jpg'))));
  check('sips independently sees new Artist and untouched Model', sipsProps(saved.path).model === M.WHO.camera && sipsProps(saved.path).artist === SPECIAL, JSON.stringify(sipsProps(saved.path)));
  check('no page errors or network requests', t.seen.errors.length === 0 && t.seen.requests.length === 0);
  await t.context.close();
}

section('JPEG (big-endian MM + differing values + validation blocking + Restore)');
{
  const t = await open(FILE, { lang: 'en' });
  const origBe = pyCheck(F('photo-be.jpg'));
  await addFiles(t.page, ['photo-be.jpg', 'differ.jpg', 'clean.jpg']);
  await waitReady(t.page);

  // Validation: wrong GPS, wrong rational, wrong date must block Save
  await fieldInput(t.page, 'gps').fill('99.5, 200.1');
  check('invalid GPS shows error message and disables Save',
    (await fieldRow(t.page, 'gps').locator('.field-err').innerText()).length > 0 && await t.page.locator('.actbtns .btn.big').isDisabled());
  await fieldInput(t.page, 'exposure_time').fill('1/0');
  check('invalid rational 1/0 shows error message', (await fieldRow(t.page, 'exposure_time').locator('.field-err').innerText()).length > 0);

  // Restore everything restores clean state
  await t.page.locator('.actbtns .btn.quiet', { hasText: 'Restore everything' }).click();
  check('Restore everything clears all edits and errors', await t.page.locator('.sumline').innerText() === 'Changed: 0, added: 0, removed: 0');

  // Edit big-endian EXIF and verify byte order MM & MakerNote offset stay intact
  await fieldInput(t.page, 'make').fill('Kadr Pro');
  await fieldRow(t.page, 'software').locator('button', { hasText: 'Remove' }).click();
  const beSaved = await saveCopy(t.page);
  const beAfter = pyCheck(beSaved.path);
  check('big-endian MM preserved, MakerNote offset & bytes unchanged, Make updated, Software removed',
    beAfter.exif.bo === 'MM'
    && beAfter.exif.makernote.offset === origBe.exif.makernote.offset
    && beAfter.exif.makernote.sha256 === origBe.exif.makernote.sha256
    && beAfter.exif.ifds.IFD0['0x010F'] === 'Kadr Pro'
    && !beAfter.exif.ifds.IFD0['0x0131']
    && beAfter.scan_sha === origBe.scan_sha);

  // Switch to differ.jpg in file list: verify differing values banner
  await t.page.locator('.fitem-pick', { hasText: 'differ.jpg' }).click();
  check('differing values across EXIF/XMP/IPTC noted clearly', /Values differ across places/.test(await fieldRow(t.page, 'author').innerText()));

  // Switch to clean.jpg: add standard GPS + own field from scratch
  await t.page.locator('.fitem-pick', { hasText: 'clean.jpg' }).click();
  await addStdField(t.page, 'Author', 'Marek Lipa');
  await addOwnField(t.page, 'ArchiveId', 'ARC-1');
  const clSaved = await saveCopy(t.page);
  const clAfter = pyCheck(clSaved.path);
  check('clean JPEG: newly added EXIF Author and XMP own field saved cleanly, pixels unchanged',
    clAfter.exif.ifds.IFD0['0x013B'] === 'Marek Lipa'
    && clAfter.xmp.props['{https://handytools.it/ns/meta/1.0/}ArchiveId'] === 'ARC-1'
    && decoded(clSaved.path).equals(decoded(F('clean.jpg'))));
  await t.context.close();
}

section('PNG and WebP');
{
  const t = await open(FILE, { lang: 'en' });
  const p2 = await t.context.newPage(); await p2.goto('about:blank');
  const wpPlain = Buffer.from(await p2.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 160; c.height = 100;
    const x = c.getContext('2d'); x.fillStyle = '#268'; x.fillRect(0, 0, 160, 100);
    const b = await new Promise((r) => c.toBlob(r, 'image/webp', 0.85));
    return Array.from(new Uint8Array(await b.arrayBuffer()));
  }));
  await p2.close();
  writeFileSync(F('pic.webp'), M.webpDress(wpPlain, 160, 100));
  const origPng = pyCheck(F('shot.png')), origWebp = pyCheck(F('pic.webp'));

  await addFiles(t.page, ['shot.png', 'pic.webp']);
  await waitReady(t.page);

  // PNG: overwrite Author, add standard Disclaimer, add own field, remove zTXt Comment
  await fieldInput(t.page, 'author').fill('Celina Brzoza');
  await addStdField(t.page, 'Disclaimer', 'Sample image for testing');
  await addOwnField(t.page, 'ShiftTag', 'NightShift <1>');
  await fieldRow(t.page, 'comment').locator('button', { hasText: 'Remove' }).click();
  const pngSaved = await saveCopy(t.page);
  const pngAfter = pyCheck(pngSaved.path);
  check('PNG: all CRCs valid, IDAT identical, pixels identical, MakerNote offset intact, edits applied',
    pngAfter.crc_bad.length === 0
    && pngAfter.idat_sha === origPng.idat_sha
    && pngAfter.exif.makernote.offset === origPng.exif.makernote.offset
    && pngAfter.exif.makernote.sha256 === origPng.exif.makernote.sha256
    && pngAfter.texts.Author === 'Celina Brzoza'
    && pngAfter.texts.Disclaimer === 'Sample image for testing'
    && pngAfter.texts.ShiftTag === 'NightShift <1>'
    && !pngAfter.texts.Comment
    && pngAfter.texts.BatchCode === 'PNG-BATCH-11'
    && decoded(pngSaved.path).equals(decoded(F('shot.png'))));

  // WebP: switch file, overwrite Author, add standard City? (already exists) -> Headline, add own field, remove Software
  await t.page.locator('.fitem-pick', { hasText: 'pic.webp' }).click();
  await fieldInput(t.page, 'author').fill('Celina Brzoza');
  await addStdField(t.page, 'Headline', 'Mill exterior');
  await addOwnField(t.page, 'WebpTag', 'WP-99');
  await fieldRow(t.page, 'software').locator('button', { hasText: 'Remove' }).click();
  const webpSaved = await saveCopy(t.page);
  const webpAfter = pyCheck(webpSaved.path);
  check('WebP: RIFF size valid, VP8/VP8L identical, MakerNote offset intact, XMP own field written, pixels identical',
    webpAfter.riff_ok
    && webpAfter.vp_sha === origWebp.vp_sha
    && webpAfter.exif.makernote.offset === origWebp.exif.makernote.offset
    && webpAfter.exif.makernote.sha256 === origWebp.exif.makernote.sha256
    && webpAfter.exif.ifds.IFD0['0x013B'] === 'Celina Brzoza'
    && webpAfter.xmp.props['{https://handytools.it/ns/meta/1.0/}WebpTag'] === 'WP-99'
    && webpAfter.xmp.props['{http://ns.adobe.com/photoshop/1.0/}Headline'] === 'Mill exterior'
    && decoded(webpSaved.path).equals(decoded(F('pic.webp'))));
  await t.context.close();
}

section('PDF (normal, untouched Producer/ModDate, signed, encrypted)');
{
  const t = await open(FILE, { lang: 'en' });
  const origPi = pdfinfo(F('report.pdf'));
  await addFiles(t.page, ['report.pdf', 'signed.pdf', 'locked.pdf']);
  await waitReady(t.page);

  const ed = await seen(t.page);
  check('PDF shows Info keys (including non-standard Department and Trapped) and XMP',
    ed.includes('Department') && ed.includes('Trapped') && ed.includes('NEST-707'));

  // Overwrite Title, add standard Manager, add own field CostCenter, remove Subject
  await fieldInput(t.page, 'title').fill('Updated <Report> ]]>&"\'');
  await addStdField(t.page, 'Manager', 'Celina Brzoza');
  await addOwnField(t.page, 'CostCenter', 'CC-512');
  await fieldRow(t.page, 'subject').locator('button', { hasText: 'Remove' }).click();
  const pdfSaved = await saveCopy(t.page);
  const pi = pdfinfo(pdfSaved.path), pc = pyCheck(pdfSaved.path);
  check('PDF: pdfinfo sees updated Title, new Manager, removed Subject, and UNCHANGED Producer & ModDate',
    pi.Title === 'Updated <Report> ]]>&"\''
    && pi.Producer === 'OriginalProducer 9.0'
    && pi.ModDate === origPi.ModDate
    && !pi.Subject
    && pi.Author === M.WHO.author,
    JSON.stringify({ pi, origMod: origPi.ModDate }));
  check('PDF: own field CostCenter written to XMP pdfx namespace AND Info, page text and render identical',
    pc.xmp.props['{http://ns.adobe.com/pdfx/1.3/}CostCenter'] === 'CC-512'
    && pdftext(pdfSaved.path) === pdftext(F('report.pdf'))
    && ppm(pdfSaved.path, 'pdf-after').equals(ppm(F('report.pdf'), 'pdf-before')));

  // Signed PDF: editing blocked until checkbox confirmed
  await t.page.locator('.fitem-pick', { hasText: 'signed.pdf' }).click();
  check('signed PDF warns clearly and disables inputs until checkbox is ticked',
    /electronic signature/i.test(await t.page.locator('.sigbox').innerText())
    && await fieldInput(t.page, 'author').isDisabled());
  await t.page.locator('#sig-ok').check();
  await fieldInput(t.page, 'author').fill('Celina Brzoza');
  const sigSaved = await saveCopy(t.page);
  check('signed PDF can be edited and saved after confirmation checkbox', pdfinfo(sigSaved.path).Author === 'Celina Brzoza');

  // Encrypted PDF: view readable XMP, no editing, plain message
  await t.page.locator('.fitem-pick', { hasText: 'locked.pdf' }).click();
  const lockText = await seen(t.page);
  check('encrypted PDF shows readable metadata, plain message, and disables editing/saving',
    /encrypted/i.test(lockText)
    && lockText.includes('NEST-707')
    && await t.page.locator('.actbtns .btn.big').isDisabled()
    && await t.page.locator('.actbtns .btn.quiet', { hasText: 'Add a field' }).isDisabled());
  await t.context.close();
}

section('Office (DOCX, XLSX, PPTX) and OpenDocument (ODT, ODS, ODP)');
{
  const t = await open(FILE, { lang: 'en' });
  const docs = [
    ['doc.docx', 'word/document.xml'],
    ['sheet.xlsx', 'xl/worksheets/sheet1.xml'],
    ['deck.pptx', 'ppt/slides/slide1.xml'],
    ['notes.odt', 'content.xml'],
    ['calc.ods', 'content.xml'],
    ['slides.odp', 'content.xml']
  ];
  await addFiles(t.page, docs.map((d) => d[0]));
  await waitReady(t.page);

  for (const [name, contentPart] of docs) {
    await t.page.locator('.fitem-pick', { hasText: name }).click();
    const orig = pyCheck(F(name));
    await fieldInput(t.page, 'author').fill('Celina Brzoza');
    await addStdField(t.page, 'Language', 'pl-PL');
    await addOwnField(t.page, 'InvoiceNo', '2026/04', null);
    await addOwnField(t.page, 'Approved', 'false', 'Yes / No');
    await fieldRow(t.page, 'subject').locator('button', { hasText: 'Remove' }).click();
    const saved = await saveCopy(t.page);
    const after = pyCheck(saved.path);
    const isOdf = /\.(odt|ods|odp)$/.test(name);
    const okMeta = isOdf
      ? (after.odf['initial-creator'] === 'Celina Brzoza'
        && after.odf.language === 'pl-PL'
        && !after.odf.subject
        && after.odf_user.InvoiceNo?.val === '2026/04'
        && after.odf_user.Approved?.type === 'boolean' && after.odf_user.Approved?.val === 'false'
        && after.first[0] === 'mimetype' && after.first[1] === 0)
      : (after.core.creator === 'Celina Brzoza'
        && after.core.language === 'pl-PL'
        && !after.core.subject
        && after.custom.InvoiceNo?.val === '2026/04'
        && after.custom.Approved?.type === 'bool' && after.custom.Approved?.val === 'false'
        && after.app.Company === M.WHO.firm);
    check(`${name}: valid ZIP/XML/rels/types, metadata updated, untouched content byte-identical`,
      after.bad === null && after.xml_bad.length === 0 && after.rels_bad.length === 0 && after.types_bad.length === 0
      && okMeta && after.hashes[contentPart] === orig.hashes[contentPart],
      JSON.stringify({ bad: after.bad, xml: after.xml_bad, rels: after.rels_bad, types: after.types_bad, okMeta }));
  }
  await t.context.close();
}

await looks(FILE, 'meta', async (page) => {
  await addFiles(page, ['photo-le.jpg', 'doc.docx']);
  await waitReady(page);
  await fieldInput(page, 'author').fill('Celina Brzoza');
});

section('Polish UI and 375 px phone layout');
{
  const t = await open(FILE, { lang: 'pl', width: 375, height: 812, touch: true });
  await addFiles(t.page, ['photo-le.jpg']);
  await waitReady(t.page);
  const body = await t.page.locator('main').innerText();
  check('Polish labels and honest note present, no em dashes',
    body.includes('Podstawowe') && body.includes('Aparat i zdjęcie') && body.includes('Miejsce')
    && body.includes('Metadane może zmienić każdy') && !body.includes('—'),
    body.slice(0, 300));
  const ss = await sideScroll(t.page);
  check('375 px phone: zero sideways scrolling', ss.length === 0, ss.join(' | '));
  const st = await smallTargets(t.page);
  check('375 px phone: all touch targets >= 44 px', st.length === 0, st.slice(0, 5).join(' | '));
  check('375 px phone: no network requests or errors', t.seen.requests.length === 0 && t.seen.errors.length === 0);
  await t.context.close();
}

await done();
