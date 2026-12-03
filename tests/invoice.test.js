const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const invoice = require('../System/jcm-invoice');
const sync = require('../System/jcm-workbook-sync');
const JSZip = require('jszip');
const xmlTools = require('@xmldom/xmldom');
const { jsPDF } = require('jspdf');
const template = fs.readFileSync(path.join(__dirname, '../System/invoice/JCM FEES INVOICE (1).docx'));
const documentXml = async (data) => (await JSZip.loadAsync(data)).file('word/document.xml').async('string');

const learner = { id: 'one', name: 'Test Learner', guardian: 'Test Parent', grade: 'Grade 1', campus: 'primary', status: 'Active' };
const options = { mode: 'new-term', term: 1, year: 2027, balanceYear: 2026, date: '2026-12-02', charges: { Tuition: '150.25', French: '20', Swimming: '5.50' }, details: {
  one: { periods: { Tuition: 'T1 2026', French: 'T2 2026' } },
  two: { periods: { Tuition: 'T1 2026' } }
} };
const db = {
  activities: [{ studentId: 'one', type: 'French', date: '2026-04-01', amount: 10, fee: 100 }],
  workbookSummaries: { one: { year: 2026, French: { balance: 30, balanceBaseline: 0 } } }
};

test('invoice uses activity workbook owing and later payments, missing values and credits', async () => {
  const [result] = invoice.prepare([learner], db, () => -25.10, sync, options);
  assert.deepEqual(result.balances, [{ cents: -2510, known: true }, { cents: 2000, known: true }, { cents: 0, known: false }]);
  assert.deepEqual(result.charges, [15025, 2000, 550]);
  assert.equal(result.total, 17065);
  assert.equal(result.term, 1);
  assert.equal(result.year, 2027);
  assert.equal(result.balanceYear, 2026);
  const [balanceOnly] = invoice.prepare([learner], db, () => -25.10, sync, { ...options, mode: 'balances', details: { one: { periods: options.details.one.periods } } });
  assert.equal(balanceOnly.total, -510);
  assert.deepEqual(balanceOnly.charges, [0, 0, 0]);
  const creditDoc = await documentXml(await invoice.renderWord(JSZip, { ...balanceOnly, reference: invoice.reference(1) }, template, xmlTools));
  assert.ok(creditDoc.includes('-$5.10'));
  assert.ok(creditDoc.includes('NEGATIVE BALANCES ARE CREDITS.'));
  assert.ok(creditDoc.includes('FEES: T1 2026'));
  assert.deepEqual(sync.activityBalance({ activities: [{ studentId: 'one', type: 'Swimming', amount: 30, fee: 20 }] }, 'one', 'Swimming', 2026), { known: true, amount: -10 });
});

test('rejects invalid inputs, missing periods and non-primary learners', () => {
  const run = (students, opts) => invoice.prepare(students, db, () => 10, sync, opts);
  assert.throws(() => run([], options), /No active primary/);
  assert.throws(() => run([{ ...learner, campus: 'academy' }], options), /primary/);
  assert.throws(() => run([{ ...learner, status: 'Inactive' }], options), /active/);
  assert.throws(() => run([learner], { ...options, date: '2026-02-31' }), /date/);
  assert.throws(() => run([learner], { ...options, charges: { ...options.charges, French: '' } }), /valid amount/);
  assert.throws(() => run([learner], { ...options, charges: { ...options.charges, French: '-1' } }), /negative/);
  assert.throws(() => run([learner], { ...options, charges: { ...options.charges, French: '0.001' } }), /decimal/);
  assert.throws(() => run([learner], { ...options, details: {} }), /term and year/);
  assert.equal(invoice.reference(1), 'jcm-2027/001');
  assert.equal(invoice.reference(1000), 'jcm-2027/1000');
  assert.throws(() => invoice.reference(0), /Invalid invoice/);
});

test('fills supplied Word template and produces separate selectable-text PDF invoices', async () => {
  const records = invoice.prepare([learner, { ...learner, id: 'two', name: 'Other Learner' }], db, () => -25.10, sync, options).map((record, index) => ({ ...record, reference: invoice.reference(index + 1) }));
  const docs = await Promise.all(records.map(async (record) => ({ name: invoice.filename(record), data: await invoice.renderWord(JSZip, record, template, xmlTools), pdf: (await invoice.render(jsPDF, JSZip, record, template, xmlTools)).output() })));
  assert.equal(docs.length, 2);
  assert.ok(docs[0].data.length < 1000000);
  assert.notEqual(docs[0].name, docs[1].name);
  const output = await documentXml(docs[0].data);
  for (const text of ['TEST LEARNER', 'TEST PARENT', 'JCM-2027/001', 'T2 2026', 'T1 2027', 'FEES: T1 2026', 'FRENCH: T2 2026', '$20.00', 'N/A', 'NOT RECORDED; TREATED AS ZERO', '$170.65']) {
    assert.ok(output.includes(text), text);
    assert.ok(docs[0].pdf.includes(text), `PDF: ${text}`);
  }
  assert.match(docs[0].pdf, /^%PDF-/);
  for (const text of ['+263775884500', '+263779432385']) {
    assert.ok(output.includes(text), `Word: ${text}`);
    assert.ok(docs[0].pdf.includes(text), `PDF: ${text}`);
  }
  const word = new xmlTools.DOMParser().parseFromString(output, 'application/xml');
  const wordText = Array.from(word.getElementsByTagNameNS('http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'p'), (p) => p.textContent);
  assert.ok(wordText.some((text) => /^NOSTRO ACCOUNT NUMBER:\s+3251123080000$/.test(text)));
  assert.ok(docs[0].pdf.includes('NOSTRO ACCOUNT NUMBER:  3251123080000'));
  assert.ok(!docs[0].pdf.includes('(NOSTRO ACCOUNT NUMBER)'));
  assert.ok(!output.includes('+263772462738'));
  assert.ok(!docs[0].pdf.includes('+263772462738'));
  assert.ok(!output.includes('Registration Fee'));
  assert.ok(!docs[0].pdf.includes('REGISTRATION'));
  assert.ok((await JSZip.loadAsync(docs[0].data)).file('word/media/image1.jpg'));
  await assert.rejects(invoice.renderWord(null, records[0]), /document library/);
  await assert.rejects(invoice.renderWord(JSZip, records[0]), /template/);
  await assert.rejects(invoice.render(null, JSZip, records[0], template), /PDF library/);
  assert.ok(docs[0].name.endsWith('.pdf'));
  assert.ok(!docs[0].name.includes('/'));
  const [clear] = invoice.prepare([learner], { activities: [] }, () => 0, sync, { ...options, mode: 'balances', details: {} });
  const clearDoc = await documentXml(await invoice.renderWord(JSZip, { ...clear, reference: invoice.reference(3) }, template, xmlTools));
  assert.ok(clearDoc.includes('N/A'));
  assert.equal(clear.total, 0);
});

test('other and expandable outstanding fields display the required values', async () => {
  const [existing] = invoice.prepare([learner], { activities: [] }, () => 0, sync, { ...options, mode: 'balances', details: {} });
  const parse = async (record) => new xmlTools.DOMParser().parseFromString(await documentXml(await invoice.renderWord(JSZip, { ...record, reference: invoice.reference(1) }, template, xmlTools)), 'application/xml');
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const cells = (doc, label) => {
    const rows = Array.from(doc.getElementsByTagNameNS(ns, 'tr'));
    const row = rows.find((element) => element.getElementsByTagNameNS(ns, 't')[0]?.textContent === label);
    return Array.from(row.childNodes).filter((node) => node.localName === 'tc').map((node) => node.textContent);
  };
  const clear = await parse(existing);
  assert.deepEqual(cells(clear, 'Other').slice(1), ['N/A', 'N/A']);
  assert.deepEqual(cells(clear, 'Outstanding Bal').slice(1), ['N/A', 'N/A']);
  const periods = 'T1 2020, T2 2020, T3 2020, '.repeat(30);
  const [newLearner] = invoice.prepare([learner], db, () => 10, sync, { ...options, details: { one: { ...options.details.one, periods: { Tuition: periods, French: 'T2 2026' } } } });
  const doc = await parse(newLearner);
  assert.ok(cells(doc, 'Outstanding Bal')[1].includes(periods.trim()));
  assert.ok(cells(doc, 'Outstanding Bal')[1].includes('FRENCH: T2 2026'));
  const row = Array.from(doc.getElementsByTagNameNS(ns, 'tr')).find((entry) => entry.textContent.includes('Outstanding Bal'));
  assert.equal(row.getElementsByTagNameNS(ns, 'trHeight').length, 0);
  assert.equal(row.getElementsByTagNameNS(ns, 'sz').length, 0);
  const invoiceTable = row.parentNode;
  assert.equal(invoiceTable.getElementsByTagNameNS(ns, 'tblpPr').length, 0);
  const pdf = await invoice.render(jsPDF, JSZip, { ...newLearner, reference: invoice.reference(1) }, template, xmlTools);
  assert.ok(pdf.getNumberOfPages() > 1, 'Long outstanding periods should continue onto additional pages.');
  assert.ok(pdf.output().includes('FRENCH: T2 2026'));
});

test('Word invoice safely preserves special characters and all balance categories', async () => {
  const specialLearner = { ...learner, name: "Anne & O'Brien", guardian: 'A < B' };
  const activities = ['French', 'Swimming'].map((type) => ({ studentId: 'one', type, fee: 10, amount: 0 }));
  const details = { one: { periods: { Tuition: 't1 & t2 2026', French: 't2 2026', Swimming: 't3 2026' } } };
  const [record] = invoice.prepare([specialLearner], { activities }, () => 10, sync, { ...options, details });
  const result = await documentXml(await invoice.renderWord(JSZip, { ...record, reference: invoice.reference(10) }, template, xmlTools));
  assert.ok(result.includes('ANNE &amp; O\'BRIEN'));
  assert.ok(result.includes('A &lt; B'));
  assert.ok(result.includes('FEES: T1 &amp; T2 2026'));
  assert.ok(result.includes('FRENCH: T2 2026'));
  assert.ok(result.includes('SWIMMING: T3 2026'));
  const doc = new xmlTools.DOMParser().parseFromString(result, 'application/xml');
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const rows = Array.from(doc.getElementsByTagNameNS(ns, 'tr'));
  const row = rows.find((element) => element.textContent.includes('Outstanding Bal'));
  assert.equal(row.getElementsByTagNameNS(ns, 'br').length, 2);
});

test('fees page limits bulk invoices to filtered primary learners and offers individual invoices', () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const source = html.slice(html.indexOf('  function InvoiceDialog('), html.indexOf('  var PAGES ='));
  const students = [learner, { ...learner, id: 'two', name: 'Academy', campus: 'academy' }, { ...learner, id: 'three', name: 'Another Primary', grade: 'Grade 2' }, { ...learner, id: 'four', name: 'Inactive', status: 'Inactive' }];
  const slots = [];
  let hook = 0;
  const context = {
    React: { Fragment: 'fragment', createElement: (type, props, ...children) => ({ type, props: props || {}, children }) },
    usePaged: (list) => ({ rows: list, offset: 0, pager: null }),
    useState4: (v) => { const i = hook++; if (!(i in slots)) slots[i] = v; return [slots[i], (value) => { slots[i] = value; }]; },
    useApp: () => ({ db: { students, payments: [] }, d: { due: () => 100, balance: () => 20, sheetPaid: () => null, paid: {} }, set() {}, campus: 'all' }),
    window: { __jcmSession: { role: 'Admin' } }, YEAR: 2026, TERM: 1, TODAY: '2026-01-01', CAMPUSES: [],
    PageHead: 'PageHead', WorkbookSyncButton: 'WorkbookSyncButton', CollectForm: 'CollectForm', Field: 'Field', Empty: 'Empty', Modal: 'Modal',
    admissionNumber: (student) => student.id, money: (n) => `$${n}`, campusName: () => 'Primary', fmtDate: (date) => date,
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  const render = () => { hook = 0; return context.FeesPanel(); };
  const all = (node) => !node || typeof node !== 'object' ? [] : [node, ...(node.children || []).flat(Infinity).flatMap(all)];
  let tree = render();
  assert.ok(all(tree).find((node) => node.props['aria-label'] === 'Invoice for Test Learner'));
  assert.equal(all(tree).find((node) => node.props['aria-label'] === 'Invoice for Academy'), undefined);
  all(tree).find((node) => node.props['aria-label'] === 'Invoice for Test Learner').props.onClick();
  tree = render();
  assert.deepEqual(Array.from(all(tree).find((node) => node.type === context.InvoiceDialog).props.students, (student) => student.id), ['one']);
  all(tree).find((node) => node.type === context.InvoiceDialog).props.onClose();
  tree = render();
  all(tree).find((node) => node.props.placeholder === 'Search learner').props.onChange({ target: { value: 'Test' } });
  tree = render();
  all(tree).find((node) => node.children.includes('Invoices for filtered primary learners')).props.onClick();
  tree = render();
  assert.deepEqual(Array.from(all(tree).find((node) => node.type === context.InvoiceDialog).props.students, (student) => student.id), ['one']);
});

test('invoice dialog reviews details and reserves shared numbers once for retries', async () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const students = [learner, { ...learner, id: 'two', name: 'Other Learner' }];
  const state = { ...db, students };
  const slots = [], downloads = [];
  let hook = 0, allocations = 0;
  const context = {
    React: { Fragment: 'fragment', createElement: (type, props, ...children) => ({ type, props: props || {}, children }), useRef: (value) => { const i = hook++; if (!(i in slots)) slots[i] = { current: value }; return slots[i]; } },
    useState4: (v) => { const i = hook++; if (!(i in slots)) slots[i] = v; return [slots[i], (value) => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
    window: {
      __jcmSession: { role: 'Admin' }, JCMWorkbookSync: sync, JSZip, jspdf: { jsPDF },
      jcmSupabaseReady: Promise.resolve({ enabled: true, hydrated: true, client: { rpc: async (name, args) => { assert.equal(name, 'jcm_reserve_invoice_numbers'); assert.equal(args.requested_count, 2); allocations++; return { data: 1, error: null }; } } }),
      JCMInvoice: { ...invoice, render: async (_, zip, record, templateData) => { assert.equal(zip, JSZip); assert.equal(templateData, 'template-data'); return { save: (name) => downloads.push({ name, record }) }; } }
    },
    fetch: async () => ({ ok: true, arrayBuffer: async () => 'template-data' }),
    console, YEAR: 2026, TODAY: '2026-12-02', Modal: 'Modal', Field: 'Field',
  };
  vm.createContext(context);
  vm.runInContext(html.slice(html.indexOf('  function InvoiceDialog('), html.indexOf('  function FeesPanel()')), context);
  const render = () => { hook = 0; return context.InvoiceDialog({ students, db: state, d: { balance: () => 10 }, term: 1, onClose() {} }); };
  const all = (node) => !node || typeof node !== 'object' ? [] : [node, ...(node.children || []).flat(Infinity).flatMap(all), ...all(node.props?.footer)];
  const set = (id, value) => all(render()).find((node) => node.props.id === id).props.onChange({ target: { value } });
  let tree = render();
  set('invoice-mode', 'new-term');
  set('invoice-year', '2027');
  for (const [id, value] of [['invoice-charge-tuition', '150.25'], ['invoice-charge-french', '20'], ['invoice-charge-swimming', '5.50']]) set(id, value);
  for (const [id, value] of [['invoice-period-one-tuition', 'T1 2026'], ['invoice-period-one-french', 'T2 2026'], ['invoice-period-two-tuition', 'T1 2026']]) set(id, value);
  all(render()).find((node) => node.type === 'button' && node.children.includes('Review invoices')).props.onClick();
  assert.equal(downloads.length, 0);
  tree = render();
  assert.equal(tree.props.title, 'Review invoices');
  const button = all(tree).find((node) => node.type === 'button' && node.children.includes('Download 2 PDFs'));
  await button.props.onClick();
  await all(render()).find((node) => node.type === 'button' && node.children.includes('Download 2 PDFs')).props.onClick();
  assert.equal(allocations, 1);
  assert.equal(downloads.length, 4);
  assert.equal(downloads[0].record.reference, 'jcm-2027/001');
  assert.equal(downloads[1].record.reference, 'jcm-2027/002');
  assert.equal(downloads[0].name, downloads[2].name);
  assert.equal(downloads[0].record.total, 20575);
  assert.equal(downloads[0].record.year, 2027);
  assert.notEqual(downloads[0].name, downloads[1].name);
});
