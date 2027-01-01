// Regresje uruchamiane także w samym Node, gdy Chrome nie może wystartować.
// Małe, zmyślone dane; bez sieci i bez nowych bibliotek.
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { form } from '../fill/test/form.mjs';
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

  check('Node: cellText omija datę w formacie warunkowym, zachowuje daty i czas', run(`
    var book = { formats: ['[>=1000]yyyy-mm-dd;0', 'yyyy-mm-dd', '[$-409]yyyy-mm-dd', '[h]:mm'] }, how = { dates:'auto', decimal:'.' };
    cellText({v:'125',s:0}, book, how) === '125' && cellText({v:'46000',s:1}, book, how) === dateByCode(46000, 'yyyy-mm-dd', false) &&
    cellText({v:'46000',s:2}, book, how) === cellText({v:'46000',s:1}, book, how) && cellText({v:'1.5',s:3}, book, how) === '36:00'`));
  for (const oldFails of [false, true]) {
    const x = context('fill'); let finish, fail;
    x.paintAll = x.autoMap = () => {};
    x.readTemplate = (name) => name === 'old' ? new Promise((ok, no) => { finish = ok; fail = no; }) : Promise.resolve({name});
    const first = x.loadTemplate('old');
    let made = false; x.makeSnapshot = () => { made = true; throw Error('should be blocked'); };
    await x.make();
    check('Node: tworzenie zablokowane podczas odczytu wzoru', !made && x.S.templateReading);
    await x.loadTemplate('new');
    if (oldFails) fail(Error('old')); else finish({name:'old'});
    await first;
    check('Node: starszy wynik/błąd wzoru nie zastępuje nowego: ' + oldFails, x.S.tpl.name === 'new' && !x.S.tplError && !x.S.templateReading);
    const pending = x.loadTemplate('old');
    // Ten sam handler resetu co w interfejsie, z zastąpionym rysowaniem.
    x.ui.first = {focus() {}};
    const reset = source('fill/src/fill.js').match(/ui\.again = el\('button'.*?onclick: function \(\) \{ (.*?) \} \}, icon/)[1];
    vm.runInContext(reset, x);
    if (oldFails) fail(Error('old')); else finish({name:'old'});
    await pending;
    check('Node: reset unieważnia odczyt i błąd wzoru: ' + oldFails, x.S.tpl === null && !x.S.tplError && !x.S.templateReading);
  }
  {
    const x = context('fill');
    vm.runInContext(source('pdf/vendor/pdf-lib.js') + '\n' + source('kit/pdfcore.js') + '\n' + source('kit/ttf.js') + '\n' + source('kit/zip.js'), x);
    x.atob = (s) => Buffer.from(s, 'base64').toString('latin1');
    x.document = {getElementById: () => ({textContent:'\n' + source('fill/fonts/fonts.txt')})};
    for (const [value, expected, warn] of [['AB','AB',false], [' A-B ','A-B',false], ['a b',null,true], ['kRAKOW','Kraków',false], ['Ж',null,true], ['Дом','Дом',false], ['',null,false]]) {
      const tpl = {bytes:new Uint8Array(form({options:['A-B','AB','Kraków','Дом','Кот']}))}, odd = {};
      const bytes = await x.fillPdf(tpl, (name) => name === 'Miasto' ? value : null, 2, odd, false);
      const saved = await x.pdfOpen(bytes), selected = saved.getForm().getDropdown('Miasto').getSelected();
      check('Node: lista PDF: ' + JSON.stringify(value), (expected === null ? selected.length === 0 : selected[0] === expected) && !!odd.option === warn);
    }
  }
  await tableRegressions(check);
  await deckRegressions(check);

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

// Wąski DOM dla zmyślonych XML testu; układ, fonty i zapis PDF są prawdziwe.
function testDom(xml) {
  const root = {nodeName:'#document', children:[], textContent:''}, stack = [root];
  for (const token of xml.match(/<[^>]+>|[^<]+/g) || []) {
    if (token.startsWith('</')) { stack.pop(); continue; }
    if (!token.startsWith('<')) { for (const e of stack) e.textContent += token; continue; }
    const attrs = Object.fromEntries([...token.matchAll(/([\w:]+)="([^"]*)"/g)].map((m) => [m[1],m[2]]));
    const e = {nodeName:token.match(/^<([^\s/>]+)/)[1], children:[], textContent:'', getAttribute:(k) => attrs[k] ?? null,
      getElementsByTagName(k) { return this.children.flatMap((c) => (c.nodeName === k ? [c] : []).concat(c.getElementsByTagName(k))); }};
    const parent = stack.at(-1), last = parent.children.at(-1);
    if (last) last.nextElementSibling = e; else parent.firstElementChild = e;
    parent.children.push(e); if (!token.endsWith('/>')) stack.push(e);
  }
  return root.firstElementChild;
}
async function tableRegressions(check) {
  const c = context('fill');
  vm.runInContext(source('pdf/vendor/pdf-lib.js') + '\n' + source('kit/zip.js') + '\n' + source('kit/ttf.js') + '\n' + source('kit/docpdf.js'), c);
  c.atob = (s) => Buffer.from(s, 'base64').toString('latin1');
  c.document = {getElementById: () => ({textContent:'\n' + source('fill/fonts/fonts.txt')})};
  c.DOMParser = class { parseFromString(xml) { return {documentElement:testDom(xml), getElementsByTagName:() => []}; } };
  const para = (text) => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>';
  const text = Array.from({length:160}, (_, i) => 'LINE' + i);
  for (const mode of ['long','lines','short','exact','exact-small','exact-fit','merged','merged-fit','horizontal','after-text', ...[55,56,57,58,59,60].flatMap((n) => ['headed-' + n, 'headed-plain-' + n, 'headed-page-' + n])]) {
    let drawn = [];
    const original = c.fontInto;
    c.fontInto = (doc, f) => { const font = original(doc, f), encode = font.encodeText; font.encodeText = (t) => { drawn.push(t); return encode.call(font, t); }; return font; };
    const lines = ['short','exact-fit','merged-fit'].includes(mode) ? text.slice(0,20) : mode.startsWith('headed-page') ? text.slice(0,+mode.slice(-2)) : text;
    const prop = '<w:trPr><w:cantSplit/>' + (mode.startsWith('exact') ? '<w:trHeight w:val="' + (mode === 'exact' ? '20000' : mode === 'exact-fit' ? '6000' : '100') + '" w:hRule="exact"/>' : '') + '</w:trPr>';
    const cell = '<w:tc><w:tcPr>' + (mode.startsWith('merged') ? '<w:vMerge w:val="restart"/>' : mode === 'horizontal' ? '<w:gridSpan w:val="2"/>' : '') + '</w:tcPr>' + (mode === 'lines' ? '<w:p><w:r>' + lines.map((s) => '<w:t>' + s + '</w:t>').join('<w:br/>') + '</w:r></w:p>' : lines.map(para).join('')) + '</w:tc>';
    const tail = mode.startsWith('merged') ? '<w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc></w:tr>' : '';
    const xml = '<w:document><w:body>' + ((mode === 'short' || mode === 'after-text' || mode.startsWith('headed')) ? Array.from({length:+(mode.match(/\d+$/) || [50])[0]}, () => para('BEFORE')).join('') : '') +
      '<w:tbl><w:tblGrid><w:gridCol w:w="5000"/>' + (mode === 'horizontal' ? '<w:gridCol w:w="5000"/>' : '') + '</w:tblGrid>' + (mode.startsWith('headed') ? '<w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc>' + para('HEAD') + '</w:tc></w:tr><w:tr><w:tc>' + para('SMALL') + '</w:tc></w:tr>' : '') + '<w:tr>' + (mode.startsWith('headed-plain') ? '' : prop) + cell + '</w:tr>' + tail + '</w:tbl><w:sectPr/></w:body></w:document>';
    const src = {text:async (n) => n === 'word/document.xml' ? xml : undefined};
    const got = await c.docToPdf(src, await c.docRead(src.text), 'Test');
    const pdf = await c.PDFLib.PDFDocument.load(got.bytes);
    const perPage = [];
    const ys = pdf.getPages().flatMap((page) => {
      const streams = page.node.Contents();
      const content = Array.from({length:streams.size()}, (_, i) => Buffer.from(c.PDFLib.decodePDFRawStream(pdf.context.lookup(streams.get(i))).decode()).toString()).join('\n');
      perPage.push((content.match(/ Tj/g) || []).length);
      return [...content.matchAll(/[-\d.]+ ([-\d.]+) Td/g)].map((m) => +m[1]);
    });
    if (mode === 'exact' || mode === 'exact-small' || mode === 'merged') check('Node: tabela ' + mode + ' ostrzega o niebezpiecznym układzie', got.notes.other.includes('tight'));
    else check('Node: tabela ' + mode + ' zachowuje każdą linię w granicach stron', lines.every((line) => drawn.filter((s) => s === line).length === 1) && ys.every((y) => y >= 70 && y <= 772) && !got.notes.other.includes('tight') && (mode !== 'short' || got.pages === 2 && perPage.join() === '50,20'));
    c.fontInto = original;
  }
}
async function deckRegressions(check) {
  const c = context('deck'); let draws = 0;
  c.drawWarm = () => draws++; c.ui = {lo:{value:'0'},hi:{value:'10'},warm:{querySelector:() => ({focus() {}})}};
  c.S.quiz = {list:[{v:5}], i:0, got:[], told:false};
  c.checkRange(); c.checkRange();
  check('Node: ponowne checkRange nie dopisuje odpowiedzi ani nie rysuje', c.S.quiz.got.length === 1 && draws === 1);
  c.refresh = () => {}; const revoked = [];
  c.URL = {createObjectURL:(f) => f.name, revokeObjectURL:(u) => revoked.push(u)};
  c.loads = (u) => new Promise((ok) => setTimeout(() => ok(u !== 'bad.png'), u === 'first.png' ? 30 : 1));
  const cards = c.cards();
  await c.takePictures(['first.png','bad.png','second.png','13.png'].map((name) => ({name,type:'image/png',size:10})));
  check('Node: obrazki według kolejności plików, dopasowanie nazw i błędy zachowane', c.S.pics[cards[0].key] === 'first.png' && c.S.pics[cards[1].key] === 'second.png' && c.S.pics[cards.find((x) => x.v === '13').key] === '13.png' && revoked.includes('bad.png'));
}
export async function roomRegressions(check) {
  const server = readFileSync(new URL('../../rooms/server.mjs', import.meta.url), 'utf8');
  const c = vm.createContext({});
  c.person = {id:'p', name:'Person', seq:1, observer:false, vote:null, streams:new Set()};
  c.room = {id:'r', code:'123', phase:'voting', scale:'fib', roundNo:1, hostId:'p', passwordHash:null, people:new Map([['p',c.person]])};
  c.SCALES = {fib:{cards:['5','8']}}; c.EXTRA_CARDS = ['?','break']; c.isHost = true; c.res = {};
  let broadcasts = 0, response;
  c.broadcastState = () => broadcasts++;
  c.sendJson = (res, status, data) => { response = {status,data}; };
  vm.runInContext(server.slice(server.indexOf('function serializeState('), server.indexOf('export async function start(')) +
    'function action(body) { switch (body.type) {' + server.slice(server.indexOf("      case 'vote':"), server.indexOf("      case 'observer':")) +
    server.slice(server.indexOf("      case 'next_round':"), server.indexOf("      case 'scale':")) + '}}', c);
  c.action({type:'vote',card:'5',roundNo:1});
  const before = response.data.state;
  check('Node: głos bieżącej rundy i pola odpowiedzi', response.status === 200 && response.data.ok && before.roundNo === 1 && before.me.card === '5' && before.people[0].voted && typeof before.no === 'number' && before.summary === null);
  c.action({type:'next_round'});
  check('Node: nowa runda zwiększa numer i czyści głosy', response.status === 200 && response.data.state.roundNo === 2 && c.person.vote === null);
  const count = broadcasts;
  c.action({type:'vote',card:'8',roundNo:1});
  check('Node: spóźniony głos nie zmienia ani nie rozsyła stanu', response.status === 409 && response.data.error === 'stale_round' && c.person.vote === null && broadcasts === count);
  c.action({type:'vote',card:'8'});
  check('Node: głos starej karty przeglądarki bez numeru działa', response.status === 200 && response.data.state.me.card === '8' && response.data.state.no > before.no);
  const client = readFileSync(new URL('../../rooms/src/room.js', import.meta.url), 'utf8');
  const x = vm.createContext({S:{roomId:'r',token:'t',state:{roundNo:1,me:{card:null}}}});
  const calls = [], messages = []; let fresh = null;
  x.apiJson = async (path, method, body) => { calls.push({path,method,body}); return method === 'POST' ? {status:409,data:{error:'stale_round'}} : {ok:true,data:{state:{roundNo:2}}}; };
  x.toast = (s) => messages.push(s); x.applyRoomState = (s) => { fresh = s; }; x.errorText = (s) => s;
  vm.runInContext(client.slice(client.indexOf('function sendAction('), client.indexOf('function enterRoom(')) +
    'function choose(c) {' + client.match(/var nextCard =[^\n]*\n\s*sendAction\([^\n]*/)[0].replace('sendAction(', 'return sendAction(') + '}', x);
  await x.choose({code:'5'});
  check('Node: klient wysyła numer i cicho odświeża stan po 409', calls[0].body.roundNo === 1 && calls[0].body.card === '5' && calls[1].method === 'GET' && calls[1].path.endsWith('/state') && fresh.roundNo === 2 && messages.length === 0);
  x.apiJson = async () => ({status:409,data:{error:'round_revealed'}});
  await x.sendAction({type:'vote',card:'5'});
  check('Node: inne błędy klienta zachowują komunikat', messages.join() === 'round_revealed');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let count = 0;
  const check = (name, value) => { assert.ok(value, name); count++; };
  await fillRegressions(check); await roomRegressions(check); await slimRegressions(check); await slimPdfRegressions(check);
  console.log('Node regressions: ' + count + ' checks passed.');
}
