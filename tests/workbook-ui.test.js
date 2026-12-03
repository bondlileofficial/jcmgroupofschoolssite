const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const sync = require('../System/jcm-workbook-sync');

test('sync button previews changes and applies only after confirmation', async () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const start = html.indexOf('  function WorkbookSyncButton() {');
  const end = html.indexOf('  function ActivitiesLegacy()', start);
  assert.ok(start >= 0 && end > start);
  const student = { id: 'one', name: 'Student Example', grade: 'Grade 1' };
  const secondStudent = { id: 'two', name: 'Another Person', grade: 'Grade 2' };
  let db = { students: [student, secondStudent], payments: [], activities: [] };
  const slots = [];
  let hook = 0;
  const state = (initial) => {
    const index = hook++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], (value) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
  };
  const messages = [];
  const rows = [
    { row: 2, surname: 'Example', forenames: 'Student', grade: 'Grade 1', fees: { charge: 100, payments: [25, 30, 5], balance: 40 }, french: null, swimming: null },
    { row: 3, surname: 'Person', forenames: 'Other', grade: 'Grade 2', fees: { charge: 200, payments: [50, 0, 0], balance: 150 }, french: null, swimming: null },
  ];
  const context = {
    h: (type, props, ...children) => ({ type, props: props || {}, children }),
    React: { Fragment: 'fragment' }, useState4: state,
    useApp: () => ({ db, d: { due: () => 100, balance: () => 100, sheetPaid: () => null }, set: (fn) => { db = fn(db); }, toast: (message) => messages.push(message) }),
    window: { JCMWorkbookSync: sync, jcmSupabaseReady: Promise.resolve({ enabled: true, hydrated: true, client: { auth: { getSession: async () => ({ data: { session: { access_token: 'fake' } } }) } } }) },
    fetch: async () => ({ ok: true, json: async () => ({ year: 2026, rows }) }),
    YEAR: 2026, Modal: 'Modal', money: (value) => `$${value}`, admissionNumber: (student) => student.id,
  };
  vm.createContext(context);
  vm.runInContext(html.slice(start, end), context);
  const render = () => { hook = 0; return context.WorkbookSyncButton(); };
  const find = (node, predicate) => {
    if (!node || typeof node !== 'object') return null;
    if (predicate(node)) return node;
    const children = [...(node.children || []), node.props?.footer];
    for (const child of children.flat(Infinity)) {
      const result = find(child, predicate);
      if (result) return result;
    }
    return null;
  };
  let tree = render();
  await find(tree, (node) => node.type === 'button' && node.children.includes('Sync workbook')).props.onClick();
  assert.equal(db.workbookSummaries, undefined);
  tree = render();
  assert.ok(find(tree, (node) => node.type === 'Modal' && node.props.title.includes('Review')));
  const match = find(tree, (node) => node.props['aria-label'] === 'Match Other Person');
  assert.ok(match);
  match.props.onChange({ target: { value: 'one' } });
  tree = render();
  assert.equal(find(tree, (node) => node.type === 'button' && node.children.includes('Apply reviewed totals')).props.disabled, true);
  find(tree, (node) => node.props['aria-label'] === 'Match Other Person').props.onChange({ target: { value: 'two' } });
  tree = render();
  assert.equal(db.workbookMatches, undefined);
  assert.equal(find(tree, (node) => node.props['aria-label'] === 'Match Other Person').props.value, 'two');
  const apply = find(tree, (node) => node.type === 'button' && node.children.includes('Apply reviewed totals'));
  assert.ok(apply && !apply.props.disabled);
  apply.props.onClick();
  assert.equal(db.workbookSummaries.one.fees.balance, 40);
  assert.equal(db.workbookSummaries.two.fees.balance, 150);
  assert.equal(db.workbookMatches['other person'], 'two');
  assert.equal(db.payments.length, 0);
  assert.match(messages[0], /2 learners/);
});

test('fee totals include only payment changes since the workbook baseline', () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const start = html.indexOf('  function derive(db, campus) {');
  const end = html.indexOf('  var csvEscape', start);
  assert.ok(start >= 0 && end > start);
  const context = { window: { JCMWorkbookSync: sync }, YEAR: 2026, TERM: 1, TODAY: '2026-01-01' };
  vm.createContext(context);
  vm.runInContext(html.slice(start, end), context);
  const student = { id: 'one', name: 'Student Example', status: 'Active' };
  const payments = [{ studentId: 'one', year: 2026, term: 1, amount: 10 }];
  const base = { students: [student], payments, activities: [], expenses: [], apps: [], staff: [], leaves: [], attendance: {} };
  const row = { forenames: 'Student', surname: 'Example', fees: { charge: 100, payments: [25, 30, 5], balance: 55 } };
  const db = sync.apply(base, sync.preview([row], base.students), 2026, '2026-01-01');
  let d = context.derive(db, 'all');
  assert.equal(d.paid.one, 60);
  assert.equal(d.balance(student), 55);
  db.payments.push({ studentId: 'one', year: 2026, term: 1, amount: 5 });
  d = context.derive(db, 'all');
  assert.equal(d.sheetPaid(student, 1), 30);
  assert.equal(d.paid.one, 65);
  assert.equal(d.balance(student), 50);
  const updated = sync.apply(db, sync.preview([{ forenames: 'Student', surname: 'Example', fees: { charge: 100, payments: [50, 30, 5], balance: null } }], [student]), 2026, 'later');
  d = context.derive(updated, 'all');
  assert.equal(d.paid.one, 85);
  assert.equal(d.balance(student), 50);
  updated.payments.push({ studentId: 'one', year: 2026, term: 2, amount: 5 });
  d = context.derive(updated, 'all');
  assert.equal(d.paid.one, 90);
  assert.equal(d.balance(student), 45);
});

test('activities show workbook owing and later payment changes independently', () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const start = html.indexOf('  function Activities() {');
  const end = html.indexOf('  function Prefs()', start);
  assert.ok(start >= 0 && end > start);
  const student = { id: 'one', name: 'Student Example', grade: 'Grade 1' };
  const db = { activities: [{ studentId: 'one', type: 'French', date: '2026-03-01', amount: 5, fee: 100 }], workbookSummaries: {
    one: { year: 2026, French: { charge: 100, payments: [10, 0, 0], baseline: 0, termBaseline: [0, 0, 0], balance: 55, balanceBaseline: 0 } },
  } };
  const context = {
    h: (type, props, ...children) => ({ type, props: props || {}, children }),
    React: { Fragment: 'fragment' }, useState4: (v) => [v, () => {}],
    usePaged: (list) => ({ rows: list, offset: 0, pager: null }), Empty: 'Empty',
    useApp: () => ({ db, d: { students: [student] }, set: () => {}, toast: () => {} }),
    window: { __jcmSession: { role: 'Teacher' }, JCMWorkbookSync: sync },
    YEAR: 2026, TODAY: '2026-03-01', PageHead: 'PageHead', WorkbookSyncButton: 'WorkbookSyncButton',
    Field: 'Field', fmtDate: (date) => date, money: (n) => `$${n}`,
  };
  vm.createContext(context);
  vm.runInContext(html.slice(start, end), context);
  const find = (node) => {
    if (!node || typeof node !== 'object') return null;
    if (node.type === 'tr' && node.props.key === 'Frenchone') return node;
    for (const child of (node.children || []).flat(Infinity)) {
      const result = find(child);
      if (result) return result;
    }
    return null;
  };
  const row = find(context.Activities());
  const cells = row.children.flat();
  assert.deepEqual(cells.slice(3, 9).map((cell) => cell.children[0]), ['$100', '$15', '$0', '$0', '$15', '$50']);
  delete db.workbookSummaries.one.French.termBaseline;
  const legacyCells = find(context.Activities()).children.flat();
  assert.deepEqual(legacyCells.slice(4, 7).map((cell) => cell.children[0]), ['Sync needed', 'Sync needed', 'Sync needed']);
});

test('activity filters combine learner, grade, activity and actual balance', () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const slots = [];
  let hook = 0;
  const students = [
    { id: 'one', name: 'Alice Adams', grade: 'Grade 1' },
    { id: 'two', name: 'Bob Adams', grade: 'Grade 2' },
    { id: 'three', name: 'Cara Adams', grade: 'Grade 1' },
  ];
  const db = {
    activities: [{ studentId: 'two', type: 'French', date: '2026-03-01', amount: 50, fee: 50 }],
    workbookSummaries: { one: { year: 2026, French: { charge: 100, payments: [20, 0, 0], baseline: 0, termBaseline: [0, 0, 0], balance: 80, balanceBaseline: 0 } } }
  };
  const context = {
    h: (type, props, ...children) => ({ type, props: props || {}, children }),
    React: { Fragment: 'fragment' },
    usePaged: (list) => ({ rows: list, offset: 0, pager: null }), Empty: 'Empty',
    useState4: (v) => { const index = hook++; if (!(index in slots)) slots[index] = v; return [slots[index], (value) => { slots[index] = value; }]; },
    useApp: () => ({ db, d: { students }, set() {}, toast() {} }),
    window: { __jcmSession: { role: 'Teacher' }, JCMWorkbookSync: sync },
    YEAR: 2026, TODAY: '2026-03-01', PageHead: 'PageHead', WorkbookSyncButton: 'WorkbookSyncButton',
    Field: 'Field', fmtDate: (date) => date, money: (n) => `$${n}`,
  };
  vm.createContext(context);
  vm.runInContext(html.slice(html.indexOf('  function Activities() {'), html.indexOf('  function Prefs()')), context);
  const render = () => { hook = 0; return context.Activities(); };
  const walk = (node) => !node || typeof node !== 'object' ? [] : [node, ...(node.children || []).flat(Infinity).flatMap(walk)];
  const rows = (tree) => walk(tree).filter((node) => node.type === 'tr' && node.props.key).map((node) => node.props.key);
  const set = (id, value) => { const tree = render(); walk(tree).find((node) => node.props.id === id).props.onChange({ target: { value } }); };
  assert.equal(rows(render()).length, 3);
  set('activity-search', ' ADAMS ');
  set('activity-grade', 'Grade 1');
  set('activity-type', 'French');
  set('activity-owing', 'owing');
  assert.deepEqual(rows(render()), ['Frenchone']);
  set('activity-owing', 'clear');
  assert.deepEqual(rows(render()), []);
  set('activity-grade', '');
  assert.deepEqual(rows(render()), ['Frenchtwo']);
  set('activity-owing', '');
  assert.deepEqual(rows(render()), ['Frenchone', 'Frenchtwo', 'Frenchthree']);
});

test('fee table displays charge, three term amounts, total paid and workbook balance', () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const start = html.indexOf('  function FeesPanel() {');
  const end = html.indexOf('  var PAGES', start);
  assert.ok(start >= 0 && end > start);
  const student = { id: 'one', name: 'Student Example', grade: 'Grade 1', status: 'Active' };
  const db = { students: [student], payments: [] };
  const context = {
    React: { Fragment: 'fragment', createElement: (type, props, ...children) => ({ type, props: props || {}, children }) },
    usePaged: (list) => ({ rows: list, offset: 0, pager: null }),
    admissionNumber: (student) => student.admissionNumber || student.id,
    useState4: (v) => [v, () => {}], useApp: () => ({ db, d: { due: () => 300.25, paid: { one: 60.3 }, balance: () => 55.75, sheetPaid: (_, term) => [25.1, 30.2, 5][term - 1] }, set: () => {}, campus: 'all' }),
    window: { __jcmSession: { role: 'Teacher' } }, YEAR: 2026, TERM: 1, CAMPUSES: [],
    PageHead: 'PageHead', WorkbookSyncButton: 'WorkbookSyncButton', CollectForm: 'CollectForm', Field: 'Field', Empty: 'Empty',
    money: (n) => `$${n}`,
  };
  vm.createContext(context);
  vm.runInContext(html.slice(start, end), context);
  const find = (node) => {
    if (!node || typeof node !== 'object') return null;
    if (node.type === 'tr' && String(node.props.className || '').includes('fee-learner-row')) return node;
    for (const child of (node.children || []).flat(Infinity)) {
      const result = find(child);
      if (result) return result;
    }
    return null;
  };
  const row = find(context.FeesPanel());
  const cells = row.children.flat();
  assert.deepEqual(cells.slice(5, 11).map((cell) => cell.children[0]), ['$300.25', '$25.10', '$30.20', '$5', '$60.30', '$55.75']);
});
