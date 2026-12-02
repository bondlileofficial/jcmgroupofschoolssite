const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const invoice = require('../System/jcm-invoice');
const sync = require('../System/jcm-workbook-sync');
const { jsPDF } = require('jspdf');
const template = `data:image/jpeg;base64,${fs.readFileSync(path.join(__dirname, '../System/jcm-invoice-template.jpg')).toString('base64')}`;

const learner = { id: 'one', name: 'Test Learner', guardian: 'Test Parent', grade: 'Grade 1', campus: 'primary', status: 'Active' };
const options = { mode: 'new-term', term: 1, year: 2027, balanceYear: 2026, date: '2026-12-02', charges: { Tuition: '150.25', French: '20', Swimming: '5.50' } };
const db = {
  activities: [{ studentId: 'one', type: 'French', date: '2026-04-01', amount: 10, fee: 100 }],
  workbookSummaries: { one: { year: 2026, French: { balance: 30, balanceBaseline: 0 } } }
};

test('invoice uses activity workbook owing and later payments, missing values and credits', () => {
  const [result] = invoice.prepare([learner], db, () => -25.10, sync, options, () => 'reference-1');
  assert.deepEqual(result.balances, [{ cents: -2510, known: true }, { cents: 2000, known: true }, { cents: 0, known: false }]);
  assert.deepEqual(result.charges, [15025, 2000, 550]);
  assert.equal(result.total, 17065);
  assert.equal(result.term, 1);
  assert.equal(result.year, 2027);
  assert.equal(result.balanceYear, 2026);
  const [balanceOnly] = invoice.prepare([learner], db, () => -25.10, sync, { ...options, mode: 'balances' }, () => 'reference-2');
  assert.equal(balanceOnly.total, -510);
  assert.deepEqual(balanceOnly.charges, [0, 0, 0]);
  const creditPdf = invoice.render(jsPDF, balanceOnly, template).output();
  assert.ok(creditPdf.includes('-$5.10'));
  assert.ok(creditPdf.includes('Negative total is a credit.'));
  assert.ok(creditPdf.includes('Balance 2026'));
  assert.deepEqual(sync.activityBalance({ activities: [{ studentId: 'one', type: 'Swimming', amount: 30, fee: 20 }] }, 'one', 'Swimming', 2026), { known: true, amount: -10 });
});

test('rejects invalid charges, year, dates, duplicate references and non-primary learners', () => {
  const run = (students, opts, reference = () => 'ref') => invoice.prepare(students, db, () => 10, sync, opts, reference);
  assert.throws(() => run([], options), /No active primary/);
  assert.throws(() => run([{ ...learner, campus: 'academy' }], options), /primary/);
  assert.throws(() => run([{ ...learner, status: 'Inactive' }], options), /active/);
  assert.throws(() => run([learner], { ...options, date: '2026-02-31' }), /date/);
  assert.throws(() => run([learner], { ...options, charges: { ...options.charges, French: '' } }), /valid amount/);
  assert.throws(() => run([learner], { ...options, charges: { ...options.charges, French: '-1' } }), /negative/);
  assert.throws(() => run([learner], { ...options, charges: { ...options.charges, French: '0.001' } }), /decimal/);
  assert.throws(() => run([learner, { ...learner, id: 'two' }], options), /unique/);
});

test('produces separate PDFs containing template details, balances, charges and credits', () => {
  let count = 0;
  const records = invoice.prepare([learner, { ...learner, id: 'two', name: 'Other Learner' }], db, () => -25.10, sync, options, () => `ref-${++count}`);
  const pdfs = records.map((record) => ({ name: invoice.filename(record), output: invoice.render(jsPDF, record, template).output() }));
  assert.equal(pdfs.length, 2);
  assert.ok(pdfs[0].output.length < 1000000, 'Individual invoices should remain small enough for bulk downloads.');
  assert.notEqual(pdfs[0].name, pdfs[1].name);
  assert.match(pdfs[0].output, /^%PDF-/);
  for (const text of ['Test Learner', 'Test Parent', 'T1 2027', '-$25.10', '$20.00', '$0.00', 'not recorded; treated as zero', '$170.65']) {
    assert.ok(pdfs[0].output.includes(text), text);
  }
  assert.throws(() => invoice.render(null, records[0]), /PDF library/);
  assert.throws(() => invoice.render(jsPDF, records[0]), /template/);
  assert.throws(() => invoice.render(jsPDF, { ...records[0], name: 'Too long '.repeat(200) }, template), /does not fit/);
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

test('invoice dialog reviews new-term charges before downloading separate PDFs', () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const students = [learner, { ...learner, id: 'two', name: 'Other Learner' }];
  const state = { ...db, students };
  const slots = [], downloads = [];
  let hook = 0, reference = 0;
  const context = {
    React: { Fragment: 'fragment', createElement: (type, props, ...children) => ({ type, props: props || {}, children }) },
    useState4: (v) => { const i = hook++; if (!(i in slots)) slots[i] = v; return [slots[i], (value) => { slots[i] = value; }]; },
    window: {
      __jcmSession: { role: 'Admin' }, JCMWorkbookSync: sync, crypto: { randomUUID: () => `ref-${++reference}` }, jspdf: { jsPDF },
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
  all(render()).find((node) => node.type === 'button' && node.children.includes('Review invoices')).props.onClick();
  assert.equal(downloads.length, 0);
  tree = render();
  assert.equal(tree.props.title, 'Review invoices');
  const button = all(tree).find((node) => node.type === 'button' && node.children.includes('Download 2 PDFs'));
  button.props.onClick();
  assert.equal(downloads.length, 2);
  assert.equal(downloads[0].record.total, 20575);
  assert.equal(downloads[0].record.year, 2027);
  assert.notEqual(downloads[0].name, downloads[1].name);
});
