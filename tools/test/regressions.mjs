// Regresje uruchamiane także w samym Node, gdy Chrome nie może wystartować.
// Małe, zmyślone dane; bez sieci i bez nowych bibliotek.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { deflateRawSync, deflateSync } from 'node:zlib';
import { Pdf, png } from '../slim/test/make.mjs';
const source = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
function context(tool) {
  const c = vm.createContext({ TextEncoder, TextDecoder, Uint8Array, Uint32Array, Blob, CompressionStream, DecompressionStream,
    console, setTimeout, clearTimeout, ICONS: {}, lang: 'en', screen: {}, window: { addEventListener() {} },
    start() {}, L: (en, pl) => c.lang === 'pl' ? pl : en, pause: async () => {} });
  vm.runInContext(source(tool + '/src/' + tool + '.js').split('\nstart({')[0], c);
  return c;
}
const rejected = async (fn, code) => { try { await fn(); return false; } catch (e) { return e.code === code; } };

export async function fillRegressions(check) {
  const c = context('fill');
  vm.runInContext(source('kit/zip.js') + '\n' + source('kit/docpdf.js'), c);
  const run = (s) => vm.runInContext(s, c, { timeout: 500 });
  check('Node: numeracja rzymska i literowa ma ograniczony zakres', run(`
    roman(1) === 'i' && roman(3999) === 'mmmcmxcix' && countAs(27, 'upperLetter') === 'AA' &&
    [0, -1, 4000, 1e100, Infinity, NaN, 1.5].every(n => ['lowerRoman', 'upperRoman', 'lowerLetter', 'upperLetter'].every(f => countAs(n, f) === String(n)))`));
  check('Node: nazwy kolumn nie zapętlają się dla nieskończoności', run("colName(Infinity) === 'Infinity' && colName(26) === 'AA'"));
  run(`S.data = { table: toTable([['A', 'B'], ['before', 'other'], ['second', 'last']], v => v || '') };
    S.tpl = { kind: 'docx', stem: 'sample', ext: '.docx', fields: [{name:'A'}] }; S.map = { A: 0 }; S.pattern = '{{A}}';
    var snap = makeSnapshot(); S.data.table.rows[0][0] = 'after'; S.map.A = 1; S.flat = false; S.pattern = 'new';`);
  check('Node: migawka oddziela dane, mapę, nazwy i ustawienia', run("valueOf('A', 0, snap) === 'before' && fileNames(snap)[0] === 'before.docx' && snap.flat === true"));
  run(`S.data = { table: toTable([['A', 'B'], ['x'.repeat(20000), 'x'.repeat(20001)], ['y'.repeat(20001), 'ok']], v => v || '') };
    S.map = { A: 0, B: 1 }; var cuts = makeSnapshot();
    cellOf(0, 0, cuts); cellOf(0, 1, cuts); cellOf(0, 1, cuts); cellOf(1, 0, cuts);`);
  const en = run('oddTexts(cuts.odd)[0]'); c.lang = 'pl'; const pl = run('oddTexts(cuts.odd)[0]'); c.lang = 'en';
  check('Node: ostrzeżenie PL/EN liczy komórki raz i wskazuje wiersze/kolumny', /characters: 2/.test(en) && /B \(B\), 2/.test(en) && /A \(A\), 3/.test(en) && /znaków: 2/.test(pl) && run('cellOf(0, 1, cuts).length === 20000'));

  check('Node: format z warunkiem daje zwykłą liczbę, kolory i części bez warunku działają', run(`
    numberByCode(125, '[>=1000]0.0," k";0', '.') === '125' && numberByCode(2500, '[<1000]0;0.0," k"', '.') === '2500' &&
    numberByCode(125, '[Red]0.00', '.') === '125.00' && numberByCode(5, '"[>1]"0', '.') === '[>1]5'`));
  check('Node: 5000 takich samych nazw jest różnych i powstaje szybko', run(`
    var big = [['A']]; for (var bn = 0; bn < 5000; bn++) big.push(['x']);
    S.data = { table: toTable(big, v => v || '') }; S.map = { A: 0 }; S.pattern = 'same'; S.from = ''; S.to = '';
    var t0 = Date.now(), nm = fileNames(), took = Date.now() - t0;
    new Set(nm).size === 5000 && nm[0] === 'same.docx' && nm[1] === 'same-2.docx' && nm[4999] === 'same-5000.docx' && took < 300`));
  {
    // dwa arkusze wybrane szybko po sobie: pierwszy czyta się dłużej
    const x = context('fill'); vm.runInContext(source('kit/zip.js'), x);
    x.paintAll = x.autoMap = x.forgetOutput = () => {};
    x.readSheet = async (b, i) => { await new Promise((ok) => setTimeout(ok, i === 0 ? 40 : 5)); return { rows: [['A'], ['sheet ' + i]] }; };
    x.cellText = (v) => v;
    vm.runInContext("S.data = { kind: 'xlsx', book: {}, sheets: [{}, {}] }", x);
    const both = [x.pickSheet(0), x.pickSheet(1)], waiting = vm.runInContext('S.reading', x);
    await Promise.all(both);
    check('Node: nazwa arkusza i dane są zawsze z ostatniego wyboru', waiting === true && vm.runInContext("S.sheet === 1 && S.data.table.rows[0][0] === 'sheet 1' && !S.reading", x));
  }

  // Zatrzymanie na await w tworzeniu dokumentu lub końcowego ZIP.
  for (const mode of ['docx', 'pdf', 'form']) {
    for (const change of ['live', 'replace', 'stop', 'zip']) {
      const x = context('fill'); vm.runInContext(source('kit/zip.js'), x);
      let release, reached;
      const gate = new Promise((ok) => { release = ok; });
      const waiting = new Promise((ok) => { reached = ok; });
      const values = [];
      x.pause = async () => {};
      x.paintMake = x.paintProgress = () => {};
      x.ui = { saveOut: { focus() {} } };
      x.fillPart = (cut, value) => value('A');
      x.zipMake = async (entries) => {
        const outer = entries[0]?.store === true;
        if ((!outer && values.length === 0 && change !== 'zip') || (outer && change === 'zip')) { reached(); await gate; }
        if (!outer) values.push(new TextDecoder().decode(entries[0].data));
        return new Blob(['zip']);
      };
      x.rowPdf = async (tpl, row, name, odd, state) => {
        if (row === 0 && change !== 'zip') { reached(); await gate; }
        values.push(x.valueOf('A', row, state) + ':' + state.flat);
        return new Uint8Array([1]);
      };
      vm.runInContext(`S.data = { table: toTable([['A','B'], ['first','bad'], ['second','bad']], v => v || '') };
        var entry = {name:'word/document.xml'};
        S.tpl = {kind: '${mode === 'form' ? 'pdf' : 'docx'}', size:1, stem:'sample', ext:'.docx', fields:[{name:'A'}], parts:[{entry,cut:{}}], list:[entry], types:''};
        S.map = {A:0}; S.pattern = '{{A}}'; S.format = '${mode === 'docx' ? 'docx' : 'pdf'}';`, x);
      const job = x.make(); await waiting;
      vm.runInContext(`S.data.table.rows[1][0] = 'changed'; S.map.A = 1; S.pattern = 'changed'; S.flat = false;`, x);
      if (change === 'replace') x.forgetOutput();
      if (change === 'stop' || change === 'zip') x.S.stop = true;
      release(); await job;
      const expected = mode === 'docx' ? ['first', 'second'] : ['first:true', 'second:true'];
      check(`Node: ${mode}, ${change}: spójne dane albo brak starego wyniku`, change === 'live'
        ? JSON.stringify(values) === JSON.stringify(expected) && x.S.out?.names[1] === 'second' + (mode === 'docx' ? '.docx' : '.pdf')
        : x.S.out === null && x.S.busy === false && x.S.outError === 'stopped');
    }
  }

  // Katalog końcowy jest miarodajny także przy data descriptor i zerach w nagłówku lokalnym.
  for (const name of ['word/document.xml', 'xl/worksheets/sheet1.xml', 'ppt/slides/slide1.xml']) {
    const data = new TextEncoder().encode('<sample>' + 'made up '.repeat(300) + '</sample>');
    const bytes = new Uint8Array(await (await c.zipMake([{ name, data }])).arrayBuffer());
    const old = c.zipList(bytes)[0], at = 30 + new TextEncoder().encode(name).length + old.csize;
    const descriptor = Buffer.alloc(16); descriptor.writeUInt32LE(0x08074b50); descriptor.writeUInt32LE(old.crc, 4); descriptor.writeUInt32LE(old.csize, 8); descriptor.writeUInt32LE(old.usize, 12);
    const streamed = Buffer.concat([bytes.subarray(0, at), descriptor, bytes.subarray(at)]);
    streamed[6] |= 8; streamed.fill(0, 14, 26); streamed[at + 16 + 8] |= 8;
    streamed.writeUInt32LE(at + 16, streamed.length - 6);
    const list = c.zipList(streamed);
    check('Node: strumieniowy Office z data descriptor: ' + name, Buffer.from(await c.zipBytes(streamed, list[0])).equals(Buffer.from(data)));
  }
  const bytes = new Uint8Array(await (await c.zipMake([{ name: 'empty', data: new Uint8Array() }])).arrayBuffer());
  const e = c.zipList(bytes)[0];
  check('Node: prawdziwy pusty wpis ZIP jest poprawny', (await c.zipBytes(bytes, e, 0)).length === 0);
  const raw = new Uint8Array(deflateRawSync(Buffer.alloc(1024, 65)));
  const entry = { ...e, method: 8, usize: 0 };
  const originalRaw = c.zipRaw; c.zipRaw = () => raw;
  check('Node: zero w katalogu ZIP nie wyłącza kontroli długości', await rejected(() => c.zipBytes(bytes, entry), 'broken'));
  check('Node: limit rozpakowania obowiązuje bez deklaracji rozmiaru', await rejected(() => c.pump('deflate-raw', false, raw, 10), 'bomb'));
  check('Node: jawny zerowy limit rozpakowania obowiązuje', await rejected(() => c.pump('deflate-raw', false, raw, 0), 'bomb'));
  c.zipRaw = originalRaw;
  const two = new Uint8Array(await (await c.zipMake([{name:'one',data:new Uint8Array(8)}, {name:'two',data:new Uint8Array(8)}])).arrayBuffer());
  c.ZIP_MOST.total = 15;
  check('Node: łączny limit archiwum', await rejected(() => c.zipList(two), 'bomb'));
  c.ZIP_MOST.total = 800e6;
  c.ZIP_MOST.one = 10;
  check('Node: twardy limit rozpakowania działa także bez argumentu most', await rejected(() => c.pump('deflate-raw', false, raw), 'bomb'));
  c.ZIP_MOST.one = 400e6;
  const packed = await c.pump('deflate', true, new Uint8Array([1,2,3]), 0);
  check('Node: wspólne pakowanie Slim zachowuje znaczenie zera', Buffer.from(await c.pump('deflate', false, packed)).equals(Buffer.from([1,2,3])));
  const blob = await c.sampleTemplate();
  const template = await c.readTemplate({name:'sample.docx',size:blob.size,arrayBuffer:()=>blob.arrayBuffer()});
  const book = await c.readXlsx(new Uint8Array(await (await c.sampleSheet()).arrayBuffer()));
  const sheet = await c.readSheet(book,0);
  check('Node: pełne dokumenty Word i Excel nadal są czytane', template.fields.length === 6 && sheet.rows.length === 4);

  const pdf = vm.createContext({}); vm.runInContext(source('pdf/src/pdf.js').slice(source('pdf/src/pdf.js').indexOf('function tagOf'), source('pdf/src/pdf.js').indexOf('\n', source('pdf/src/pdf.js').indexOf('function tagOf'))), pdf);
  check('Node: numeracja stron PDF ma skończony czas pracy', vm.runInContext("tagOf(Infinity) === 'Infinity' && tagOf(26) === 'AA'", pdf, {timeout:500}));
}

/** Duży, poprawny obraz szary i mała strona tekstowa. Bez zdjęć i bez danych prawdziwych osób. */
export function imagePages() {
  const pdf = new Pdf(), root = pdf.alloc(), pages = pdf.alloc();
  const image = pdf.add('<< /Type /XObject /Subtype /Image /Width 9000 /Height 8000 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode >>', deflateSync(Buffer.alloc(9000 * 8000, 40)));
  const draw = pdf.add('<< >>', 'q 200 0 0 200 0 0 cm /Large Do Q');
  const first = pdf.add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 200 200] /Resources << /XObject << /Large ${image} 0 R >> >> /Contents ${draw} 0 R >>`);
  const font = pdf.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const text = pdf.add('<< >>', 'BT /F1 14 Tf 10 100 Td (Made up page) Tj ET\n' + '% padding for a smaller copy\n'.repeat(10000));
  const second = pdf.add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${text} 0 R >>`);
  pdf.set(pages, `<< /Type /Pages /Kids [${first} 0 R ${second} 0 R] /Count 2 >>`);
  pdf.set(root, `<< /Type /Catalog /Pages ${pages} 0 R >>`);
  return pdf.build({root});
}

export async function slimRegressions(check) {
  for (const fault of ['large', 'warning', 'null', 'cached-null', 'ok']) {
    const c = context('slim'), copied = [], drawn = [];
    const holder = { warnings: 0 };
    c.document = { createElement: () => ({ getContext: () => ({}) }) };
    c.toJpeg = async () => new Blob(['image']);
    c.pdfOpen = async () => ({});
    c.pdfWrite = async () => new Uint8Array([9]);
    c.shut = () => {};
    c.PDFLib = { PDFDocument: { create: async () => ({
      embedJpg: async () => ({}), copyPages: async (src, indexes) => { copied.push(...indexes); return indexes; },
      addPage: (page) => ({ drawImage: () => drawn.push(page) })
    }) } };
    c.pdfjsLib = { OPS: { dependency: 1 } };
    c.openForView = async (bytes, strict) => {
      if (!strict) throw new Error('export must be strict');
      return { numPages: 2, slimEngine: holder, getPage: async (i) => ({
        getViewport: () => ({ width: 10, height: 10 }), cleanup() {},
        getOperatorList: async () => fault === 'null' || fault === 'cached-null' ? { fnArray:[1],argsArray:[['image']] } : {fnArray:[],argsArray:[]},
        objs: { get: (id, ok) => ok(null) },
        render: () => ({ promise: (async () => {
          if (fault === 'large' && i === 1) throw new Error('Image exceeded maximum allowed size and was removed.');
          if (fault === 'warning' && i === 1) holder.warnings++;
        })() })
      }) };
    };
    const result = await c.flatten(new Uint8Array([1, 2]), {dpi:72,q:0.5}, async () => {});
    const expected = fault === 'ok' ? [] : fault === 'null' || fault === 'cached-null' ? [1,2] : [1];
    check('Node: Slim zachowuje stronę przy ' + fault, JSON.stringify(result.kept) === JSON.stringify(expected) && copied.length === expected.length && drawn.length === 2 - expected.length);
    if (expected.length === 2) check('Node: gdy nic nie spłaszczono, zwracane są oryginalne bajty', Buffer.from(result.bytes).equals(Buffer.from([1,2])));
    c.lang = 'en'; const en = c.keptText([1,2]); c.lang = 'pl'; const pl = c.keptText([1,2]);
    check('Node: Slim pokazuje zachowane strony w PL i EN', /Pages left untouched.*1, 2/.test(en) && /Strony zostawione bez zmian.*1, 2/.test(pl));
  }
}

export async function slimPdfRegressions(check) {
  // Only the geometry class needs a stub here: these checks parse operator lists, never draw pixels.
  const oldMatrix = globalThis.DOMMatrix, oldSelf = globalThis.self, oldWorker = globalThis.pdfjsWorker, oldPost = globalThis.postMessage;
  if (!oldMatrix) globalThis.DOMMatrix = class {};
  let warnings = 0;
  globalThis.postMessage = (data) => { if (data.targetName === 'handy-slim-warning') warnings++; };
  const c = context('slim'); c.raw = () => source('pdf/vendor/pdf.worker.mjs');
  const code = c.engineCode(true).replace(/\}\)\(\);\s*$/, 'globalThis.pdfjsWorker = {WorkerMessageHandler};})();');
  vm.runInThisContext(code, {timeout:3000});
  const lib = await import('../pdf/vendor/pdf.mjs');
  const task = lib.getDocument({data:new Uint8Array(imagePages()), stopAtErrors:true, maxImageSize:64e6, verbosity:0});
  try {
    const doc = await task.promise;
    try { await (await doc.getPage(1)).getOperatorList(); } catch (e) { /* PDF.js may also reject instead of recovering. */ }
    check('Node: prawdziwy PDF.js zgłasza pominięcie obrazu 72 mln pikseli nawet po odzyskaniu pustej listy', warnings > 0);
    const before = warnings, page = await doc.getPage(2), ops = await page.getOperatorList();
    check('Node: prawdziwy PDF.js nadal czyta zwykłą stronę bez ostrzeżeń o utracie obrazu', ops.fnArray.includes(lib.OPS.showText) && warnings === before);
    vm.runInContext(source('pdf/vendor/pdf-lib.js') + '\n' + source('kit/zip.js') + '\n' + source('kit/pdfcore.js'), c);
    // Rasteryzację zastępuje mały zmyślony PNG. Czytanie, błędy PDF.js, kopiowanie i zapis stron są prawdziwe.
    const picture = png(1,1,Buffer.from([20,40,60]));
    const create = c.PDFLib.PDFDocument.create;
    c.PDFLib.PDFDocument.create = async (options) => { const out = await create(options); out.embedJpg = (data) => out.embedPng(data); return out; };
    c.document = {createElement: () => ({ getContext: () => ({}) })};
    c.toJpeg = async () => new Blob([picture]); c.shut = () => {};
    c.pdfjsLib = lib;
    const freshTask = lib.getDocument({data:new Uint8Array(imagePages()),stopAtErrors:true,maxImageSize:64e6,verbosity:0});
    const fresh = await freshTask.promise;
    c.openForView = async () => {
      fresh.slimEngine = {get warnings() {return warnings;}};
      const get = fresh.getPage.bind(fresh);
      return {numPages:fresh.numPages,slimEngine:fresh.slimEngine,getPage:async (i) => {
        const page = await get(i); page.render = () => ({promise:Promise.resolve()}); return page;
      }};
    };
    const result = await c.flatten(new Uint8Array(imagePages()), {dpi:72,q:0.5}, async () => {});
    await freshTask.destroy();
    const copy = await c.pdfOpen(result.bytes);
    const large = copy.context.enumerateIndirectObjects().map((p) => p[1]).find((o) => c.isStream(o) && c.numOf(c.look(o.dict,'Width')) === 9000);
    check('Node: po prawdziwym zapisie PDF duży obraz zachowuje wymiary i bajty', result.kept.join() === '1' && copy.getPageCount() === 2 && large && c.numOf(c.look(large.dict,'Height')) === 8000 && Buffer.from(large.contents).equals(deflateSync(Buffer.alloc(9000*8000,40))));

  } finally {
    await task.destroy();
    if (!oldMatrix) delete globalThis.DOMMatrix;
    if (oldPost === undefined) delete globalThis.postMessage; else globalThis.postMessage = oldPost;
    if (oldSelf === undefined) delete globalThis.self; else globalThis.self = oldSelf;
    if (oldWorker === undefined) delete globalThis.pdfjsWorker; else globalThis.pdfjsWorker = oldWorker;
  }
}
