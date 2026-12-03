const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const invoice = require('../System/jcm-invoice');
const sync = require('../System/jcm-workbook-sync');
const { jsPDF } = require('jspdf');
const template = `data:image/jpeg;base64,${fs.readFileSync(path.join(__dirname, '../System/invoice/template.jpg')).toString('base64')}`;

const learner = { id: 'one', name: 'Test Learner', guardian: 'Test Parent', grade: 'Grade 1', campus: 'primary', status: 'Active' };
const options = { mode: 'new-term', term: 1, year: 2027, balanceYear: 2026, date: '2026-12-02', charges: { Tuition: '150.25', French: '20', Swimming: '5.50' }, details: {
  one: { registration: true, registrationTerm: 2, registrationYear: 2026, periods: { Tuition: 'T1 2026', French: 'T2 2026' } },
  two: { periods: { Tuition: 'T1 2026' } }
} };
const db = {
  activities: [{ studentId: 'one', type: 'French', date: '2026-04-01', amount: 10, fee: 100 }],
  workbookSummaries: { one: { year: 2026, French: { balance: 30, balanceBaseline: 0 } } }
};

test('invoice uses activity workbook owing and later payments, missing values and credits', () => {
  const [result] = invoice.prepare([learner], db, () => -25.10, sync, options);
  assert.deepEqual(result.balances, [{ cents: -2510, known: true }, { cents: 2000, known: true }, { cents: 0, known: false }]);
  assert.deepEqual(result.charges, [15025, 2000, 550]);
  assert.equal(result.total, 19065);
  assert.equal(result.registrationPeriod, 'T2 2026');
  assert.equal(result.term, 1);
  assert.equal(result.year, 2027);
  assert.equal(result.balanceYear, 2026);
  const [balanceOnly] = invoice.prepare([learner], db, () => -25.10, sync, { ...options, mode: 'balances', details: { one: { periods: options.details.one.periods } } });
  assert.equal(balanceOnly.total, -510);
  assert.deepEqual(balanceOnly.charges, [0, 0, 0]);
  const creditPdf = invoice.render(jsPDF, { ...balanceOnly, reference: invoice.reference(1) }, template).output();
  assert.ok(creditPdf.includes('-$5.10'));
  assert.ok(creditPdf.includes('Negative balances are credits.'));
  assert.ok(creditPdf.includes('Fees: T1 2026'));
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
  assert.throws(() => run([learner], { ...options, details: { one: { ...options.details.one, registrationTerm: 4 } } }), /registration term/);
  assert.equal(invoice.reference(1), 'jcm-2027/001');
  assert.equal(invoice.reference(1000), 'jcm-2027/1000');
  assert.throws(() => invoice.reference(0), /Invalid invoice/);
});

test('produces separate PDFs containing template details, balances, charges and credits', () => {
  const records = invoice.prepare([learner, { ...learner, id: 'two', name: 'Other Learner' }], db, () => -25.10, sync, options).map((record, index) => ({ ...record, reference: invoice.reference(index + 1) }));
  const pdfs = records.map((record) => ({ name: invoice.filename(record), output: invoice.render(jsPDF, record, template).output() }));
  assert.equal(pdfs.length, 2);
  assert.ok(pdfs[0].output.length < 1000000, 'Individual invoices should remain small enough for bulk downloads.');
  assert.notEqual(pdfs[0].name, pdfs[1].name);
  assert.match(pdfs[0].output, /^%PDF-/);
  for (const text of ['Test Learner', 'Test Parent', 'jcm-2027/001', 'T2 2026', 'T1 2027', 'Fees: T1 2026', 'French: T2 2026', '$20.00', 'N/A', 'not recorded; treated as zero', '$190.65']) {
    assert.ok(pdfs[0].output.includes(text), text);
  }
  assert.throws(() => invoice.render(null, records[0]), /PDF library/);
  assert.throws(() => invoice.render(jsPDF, records[0]), /template/);
  assert.throws(() => invoice.render(jsPDF, { ...records[0], name: 'Too long '.repeat(200) }, template), /does not fit/);
  assert.ok(!pdfs[0].name.includes('/'));
  const [clear] = invoice.prepare([learner], { activities: [] }, () => 0, sync, { ...options, mode: 'balances', details: {} });
  const clearPdf = invoice.render(jsPDF, { ...clear, reference: invoice.reference(3) }, template).output();
  assert.ok(clearPdf.includes('N/A'));
  assert.equal(clear.total, 0);
});

test('registration, other and outstanding fields display the required values', () => {
  const [existing] = invoice.prepare([learner], { activities: [] }, () => 0, sync, { ...options, mode: 'balances', details: {} });
  const texts = [];
  class PDF {
    addImage() {} setFont() {} setFontSize() {} setFillColor() {} rect() {}
    getTextWidth(text) { return String(text).length; }
    splitTextToSize(text) { return [text]; }
    text(value, x, y) { texts.push({ value, x, y }); }
  }
  invoice.render(PDF, { ...existing, reference: invoice.reference(1) }, 'template');
  for (const [x, y] of [[97, 130.4], [147, 130.4], [97, 155], [147, 155], [97, 161], [147, 161]]) {
    assert.ok(texts.some((entry) => entry.x === x && entry.y === y && entry.value === 'N/A'));
  }
  texts.length = 0;
  const [newLearner] = invoice.prepare([learner], db, () => 10, sync, options);
  invoice.render(PDF, { ...newLearner, reference: invoice.reference(2) }, 'template');
  assert.ok(texts.some((entry) => entry.x === 97 && entry.y === 130.4 && entry.value === 'T2 2026'));
  assert.ok(texts.some((entry) => entry.x === 147 && entry.y === 130.4 && entry.value === '$20.00'));
  assert.ok(texts.some((entry) => Array.isArray(entry.value) && entry.value[0].includes('Fees: T1 2026') && entry.value[0].includes('French: T2 2026')));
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
      __jcmSession: { role: 'Admin' }, JCMWorkbookSync: sync, jspdf: { jsPDF },
      jcmSupabaseReady: Promise.resolve({ enabled: true, hydrated: true, client: { rpc: async (name, args) => { assert.equal(name, 'jcm_reserve_invoice_numbers'); assert.equal(args.requested_count, 2); allocations++; return { data: 1, error: null }; } } }),
      JCMInvoice: { ...invoice, render: (_, record, templateData) => { assert.equal(templateData, 'template-data'); return { save: (name) => downloads.push({ name, record }) }; } }
    },
    document: { createElement: () => ({ getContext: () => ({ drawImage() {} }), toDataURL: () => 'template-data' }) },
    console, YEAR: 2026, TODAY: '2026-12-02', Modal: 'Modal', Field: 'Field',
  };
  vm.createContext(context);
  vm.runInContext(html.slice(html.indexOf('  function InvoiceDialog('), html.indexOf('  function FeesPanel()')), context);
  const render = () => { hook = 0; return context.InvoiceDialog({ students, db: state, d: { balance: () => 10 }, term: 1, onClose() {} }); };
  const all = (node) => !node || typeof node !== 'object' ? [] : [node, ...(node.children || []).flat(Infinity).flatMap(all), ...all(node.props?.footer)];
  const set = (id, value) => all(render()).find((node) => node.props.id === id).props.onChange({ target: { value } });
  let tree = render();
  all(tree).find((node) => node.type === 'img').props.onLoad({ currentTarget: { naturalWidth: 100, naturalHeight: 100 } });
  set('invoice-mode', 'new-term');
  set('invoice-year', '2027');
  for (const [id, value] of [['invoice-charge-tuition', '150.25'], ['invoice-charge-french', '20'], ['invoice-charge-swimming', '5.50']]) set(id, value);
  for (const [id, value] of [['invoice-period-one-tuition', 'T1 2026'], ['invoice-period-one-french', 'T2 2026'], ['invoice-period-two-tuition', 'T1 2026']]) set(id, value);
  all(render()).find((node) => node.props.id === 'invoice-registration-one').props.onChange({ target: { checked: true } });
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
  assert.equal(downloads[0].record.total, 22575);
  assert.equal(downloads[0].record.year, 2027);
  assert.notEqual(downloads[0].name, downloads[1].name);
});
