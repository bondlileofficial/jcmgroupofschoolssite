const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const sync = require('../System/jcm-workbook-sync');
const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');

function harness(page) {
  const slots = [];
  let hook = 0, effects = [];
  const state = (initial) => {
    const index = hook++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], (value) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
  };
  const effect = (fn, deps) => {
    const index = hook++;
    if (!slots[index] || deps.some((v, i) => v !== slots[index][i])) effects.push(fn);
    slots[index] = deps;
  };
  const students = Array.from({ length: 25 }, (_, i) => ({
    id: `S${i + 1}`, name: `Learner ${i + 1}`, grade: i < 13 ? 'Grade 1' : 'Grade 2',
    guardian: i % 2 ? 'Parent Jones' : 'Parent Smith', phone: i % 2 ? '077100' : '078200',
    gender: i % 2 ? 'Male' : 'Female', campus: 'primary', status: 'Active'
  }));
  const db = { students, payments: [], activities: students.flatMap((student, i) => [
    { studentId: student.id, type: 'French', fee: 100, amount: i % 2 ? 100 : 20, date: '2026-03-01' },
    { studentId: student.id, type: 'Swimming', fee: 50, amount: 10, date: '2026-03-01' }
  ]) };
  const createElement = (type, props, ...children) => ({ type, props: props || {}, children });
  let campus = 'all';
  const context = {
    React: { Fragment: 'fragment', createElement }, h: createElement, useState: state, useState4: state, useEffect: effect,
    useApp: () => ({ db, d: { students, due: () => 100, balance: (s) => Number(s.id.slice(1)) % 2 ? 50 : 0, sheetPaid: () => null, paid: {} }, set() {}, toast() {}, campus }),
    window: { __jcmSession: { role: 'Admin' }, JCMWorkbookSync: sync },
    YEAR: 2026, TERM: 1, TODAY: '2026-03-01', CAMPUSES: [],
    admissionNumber: (student) => student.id, money: (n) => `$${n}`, campusName: () => 'Primary', fmtDate: (date) => date,
    PageHead: 'PageHead', WorkbookSyncButton: 'WorkbookSyncButton', CollectForm: 'CollectForm', Field: 'Field', Empty: 'Empty', Modal: 'Modal', Pager: 'Pager'
  };
  vm.createContext(context);
  vm.runInContext(html.slice(html.indexOf('  function usePaged('), html.indexOf('  function Empty(')), context);
  if (page === 'fees') vm.runInContext(html.slice(html.indexOf('  function InvoiceDialog('), html.indexOf('  var PAGES =')), context);
  else vm.runInContext(html.slice(html.indexOf('  function Activities()'), html.indexOf('  function Prefs()')), context);
  const render = () => { hook = 0; effects = []; const tree = page === 'fees' ? context.FeesPanel() : context.Activities(); effects.forEach((fn) => fn()); return tree; };
  const all = (node) => !node || typeof node !== 'object' ? [] : [node, ...(node.children || []).flat(Infinity).flatMap(all)];
  const find = (tree, predicate) => all(tree).find(predicate);
  const pager = (tree) => find(tree, (n) => n.type === 'Pager');
  const change = (id, value) => find(render(), (n) => n.props.id === id).props.onChange({ target: { value } });
  return { render, find, all, pager, change, context, setCampus: (value) => { campus = value; } };
}

test('fees show 12 learners per page while totals and invoice scope include all matching learners', () => {
  const app = harness('fees');
  let tree = app.render();
  const rows = () => app.all(tree).filter((n) => n.type === 'tr' && String(n.props.className || '').includes('fee-learner-row'));
  assert.equal(rows().length, 12);
  assert.equal(app.find(tree, (n) => n.type === 'CollectForm'), undefined);
  assert.equal(rows()[0].children[0].children[0], 1);
  assert.equal(rows()[11].children[0].children[0], 12);
  assert.equal(app.pager(tree).props.total, 25);
  assert.equal(app.pager(tree).props.pages, 3);
  app.pager(tree).props.onPage(1);
  tree = app.render();
  assert.equal(rows().length, 12);
  assert.equal(rows()[0].children[0].children[0], 13);
  assert.equal(app.pager(tree).props.page, 1);
  app.pager(tree).props.onPage(2);
  tree = app.render();
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].children[0].children[0], 25);
  assert.equal(app.pager(tree).props.page, 2);
  app.pager(tree).props.onPage(1);
  tree = app.render();
  app.find(tree, (n) => n.children.includes('Invoices for filtered primary learners')).props.onClick();
  tree = app.render();
  assert.equal(app.find(tree, (n) => n.type === app.context.InvoiceDialog).props.students.length, 25);
  app.change('fees-parent', 'SMITH');
  tree = app.render(); tree = app.render();
  assert.equal(app.pager(tree).props.page, 0);
  assert.equal(app.pager(tree).props.total, 13);
  assert.equal(rows()[0].children[0].children[0], 1);
  app.change('fees-gender', 'female');
  app.change('fees-balance', 'owing');
  tree = app.render(); tree = app.render();
  assert.equal(app.pager(tree).props.total, 13);
  app.change('fees-balance', 'clear');
  tree = app.render(); tree = app.render();
  assert.equal(app.pager(tree).props.total, 0);
});

test('fees omit phone and campus filters and follow the main campus selection', () => {
  const app = harness('fees');
  app.context.useApp().db.students[0].campus = 'academy';
  let tree = app.render();
  assert.equal(app.find(tree, (n) => n.type === 'Field' && n.props.label === 'Phone number'), undefined);
  assert.equal(app.find(tree, (n) => n.type === 'Field' && n.props.label === 'Campus'), undefined);
  for (const label of ['Term', 'Learner name or ID', 'Grade', 'Parent / guardian', 'Gender', 'Balance']) {
    assert.ok(app.find(tree, (n) => n.type === 'Field' && n.props.label === label), label);
  }
  app.setCampus('academy');
  tree = app.render(); tree = app.render();
  assert.equal(app.pager(tree).props.total, 1);
  assert.equal(app.find(tree, (n) => n.type === 'tr' && n.props.key === 'S1').children[0].children[0], 1);
  assert.equal(app.find(tree, (n) => n.children.includes('Invoices for filtered primary learners')).props.disabled, true);
  app.setCampus('primary');
  tree = app.render(); tree = app.render();
  assert.equal(app.pager(tree).props.total, 24);
  assert.equal(app.find(tree, (n) => n.type === 'tr' && n.props.key === 'S1'), undefined);
  app.find(tree, (n) => n.children.includes('Invoices for filtered primary learners')).props.onClick();
  tree = app.render();
  assert.equal(app.find(tree, (n) => n.type === app.context.InvoiceDialog).props.students.length, 24);
});

test('fees retain payment editing and invoices without learner detail editing', () => {
  const app = harness('fees');
  app.context.useApp().db.payments.push({ id: 'P1', studentId: 'S1', amount: 10, date: '2026-03-01', term: 1, year: 2026 });
  let tree = app.render();
  const history = app.find(tree, (node) => node.props.className === 'fee-payments');
  assert.ok(app.all(history).find((node) => node.type === 'input' && node.props.type === 'date'));
  assert.ok(app.all(history).find((node) => node.type === 'input' && node.props.type === 'number'));
  assert.equal(app.find(tree, (node) => node.type === 'button' && node.children.includes('Edit details')), undefined);
  app.find(tree, (node) => node.props['aria-label'] === 'Invoice for Learner 1').props.onClick();
  tree = app.render();
  assert.equal(app.find(tree, (node) => node.type === app.context.InvoiceDialog).props.students[0].id, 'S1');
  app.context.useApp().db.students[0].campus = 'secondary';
  tree = app.render();
  const firstRow = app.find(tree, (node) => node.type === 'tr' && node.props.key === 'S1');
  assert.equal(firstRow.children[firstRow.children.length - 1].children[0], '—');
  app.context.window.__jcmSession.role = 'Teacher';
  tree = app.render();
  const secondRow = app.find(tree, (node) => node.type === 'tr' && node.props.key === 'S2');
  assert.equal(secondRow.children[secondRow.children.length - 1].children[0], '—');
  assert.ok(html.includes('.fee-table .fee-payments{width:230px;min-width:230px;max-width:230px}'));
});

test('the dashboard has no separate top-bar SMS shortcut', () => {
  assert.equal(html.includes('jcm-send-sms'), false);
  assert.equal(html.includes('showSmsPanel'), false);
  assert.ok(html.includes('communication: Communication'));
});

test('the dashboard shows inactive learners for the selected campus and opens student records', () => {
  assert.ok(html.includes('const inactiveLearners = d.students.filter((s) => s.status === "Inactive").length;'));
  assert.ok(html.includes('label: "Inactive Learners", value: inactiveLearners.toLocaleString()'));
  assert.ok(html.includes('route === "inactiveStudents" ? "students" : route'));
});

test('activities default to French, number filtered learners and retain both-category paging', () => {
  const app = harness('activities');
  let tree = app.render();
  const rowNodes = () => app.all(tree).filter((n) => n.type === 'tr' && n.props.key);
  const rows = () => rowNodes().map((n) => n.props.key);
  assert.equal(app.pager(tree).props.total, 25);
  assert.equal(app.find(tree, (n) => n.props.id === 'activity-type').props.value, 'French');
  assert.equal(rows().length, 12);
  assert.equal(rowNodes()[0].children[0].children[0], 1);
  assert.equal(app.find(tree, (n) => n.children.includes('Record activity payment')), undefined);
  assert.equal(app.find(tree, (n) => n.type === 'th' && n.children.includes('Last paid')), undefined);
  assert.ok(app.find(tree, (n) => n.type === 'WorkbookSyncButton'));
  app.pager(tree).props.onPage(1);
  tree = app.render();
  assert.equal(rowNodes()[0].children[0].children[0], 13);
  app.change('activity-type', '');
  tree = app.render(); tree = app.render();
  assert.equal(rows().length, 24);
  assert.ok(rows().includes('FrenchS1') && rows().includes('SwimmingS1'));
  assert.equal(rowNodes().find((row) => row.props.key === 'SwimmingS1').children[0].children[0], 1);
  assert.ok(!rows().includes('FrenchS13') && !rows().includes('SwimmingS13'));
  app.pager(tree).props.onPage(1);
  tree = app.render();
  assert.ok(rows().includes('FrenchS13') && rows().includes('SwimmingS13'));
  app.pager(tree).props.onPage(2);
  tree = app.render();
  assert.deepEqual(rows(), ['FrenchS25', 'SwimmingS25']);
  app.change('activity-type', 'French');
  app.change('activity-owing', 'owing');
  tree = app.render(); tree = app.render();
  assert.equal(app.pager(tree).props.page, 0);
  assert.equal(app.pager(tree).props.total, 13);
  assert.equal(rows().length, 12);
  assert.equal(rowNodes()[0].children[0].children[0], 1);
  app.pager(tree).props.onPage(1);
  tree = app.render();
  assert.deepEqual(rows(), ['FrenchS25']);
  app.change('activity-grade', 'Grade 1');
  tree = app.render(); tree = app.render();
  assert.equal(app.pager(tree).props.total, 7);
  assert.equal(app.pager(tree).props.page, 0);
});
