const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

for (const collection of ['students', 'apps']) {
test(`${collection} changes wait for Supabase confirmation and retry without duplication`, async () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const start = html.indexOf('  function useConfirmedStudentChange(db, set, collection = "students") {');
  const end = html.indexOf('  function StudentForm(', start);
  assert.ok(start >= 0 && end > start);
  const slots = [];
  let hook = 0;
  let effects = [];
  let db = { students: [], apps: [] };
  let fail = true;
  const saved = [];
  const notices = [];
  const status = {
    enabled: true, hydrated: true,
    flushState: async (state) => {
      if (fail) throw new Error('offline');
      saved.push(structuredClone(state));
    },
  };
  const context = {
    React: {
      useState: (initial) => {
        const index = hook++;
        if (!(index in slots)) slots[index] = initial;
        return [slots[index], (value) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
      },
      useRef: (initial) => {
        const index = hook++;
        if (!(index in slots)) slots[index] = { current: initial };
        return slots[index];
      },
      useEffect: (fn, deps) => {
        const index = hook++;
        if (!slots[index] || deps.some((value, i) => value !== slots[index][i])) effects.push(fn);
        slots[index] = deps;
      },
    },
    window: { jcmSupabase: status, jcmSupabaseReady: Promise.resolve(status), jcmShowSyncNotice: (message) => notices.push(message) },
  };
  vm.createContext(context);
  vm.runInContext(html.slice(start, end), context);
  const render = () => {
    hook = 0; effects = [];
    const result = context.useConfirmedStudentChange(db, (fn) => { db = fn(db); }, collection);
    effects.forEach((effect) => effect());
    return result;
  };
  let confirmations = 0;
  let state = render();
  state.submit((previous) => ({ ...previous, [collection]: [...previous[collection], { id: 'one' }] }), () => confirmations++);
  state = render();
  assert.equal(state.saving, true);
  await new Promise((resolve) => setImmediate(resolve));
  state = render();
  assert.match(state.error, /not been confirmed.*offline/i);
  assert.equal(confirmations, 0);
  assert.equal(db[collection].length, 1);
  assert.match(notices[0], /not been confirmed/);
  fail = false;
  state.submit(() => { throw new Error('retry must not reapply'); }, () => {});
  render();
  await new Promise((resolve) => setImmediate(resolve));
  state = render();
  assert.equal(confirmations, 1);
  assert.equal(state.error, '');
  assert.equal(db[collection].length, 1);
  assert.equal(saved[0][collection][0].id, 'one');
});
}

test('student changes are blocked until the shared database is hydrated', () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const start = html.indexOf('  function useConfirmedStudentChange(db, set, collection = "students") {');
  const end = html.indexOf('  function StudentForm(', start);
  let error;
  const context = {
    React: {
      useState: (value) => [value, (next) => { if (typeof next === 'string') error = next; }],
      useRef: (value) => ({ current: value }), useEffect: () => {},
    },
    window: { jcmSupabase: { enabled: true, hydrated: false } },
  };
  vm.createContext(context);
  vm.runInContext(html.slice(start, end), context);
  let applied = false;
  context.useConfirmedStudentChange({ students: [] }, () => { applied = true; }).submit(() => {}, () => {});
  assert.equal(applied, false);
  assert.match(error, /shared Supabase database/);
});

test('editing admission number keeps the internal ID and linked records', () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const source = html.slice(html.indexOf('  function admissionNumber('), html.indexOf('  function StudentProfile('));
  const original = { id: 'JCM-0001', name: 'Learner', dob: '2018-01-01', guardian: 'Parent', campus: 'primary', grade: 'Grade 1', scholarshipPercent: 0 };
  let db = { students: [original, { id: 'JCM-0002', admissionNumber: 'OTHER' }], payments: [{ studentId: original.id }], attendance: { day: { [original.id]: 'P' } }, exams: [{ marks: { [original.id]: 75 } }] };
  const slots = [];
  let hook = 0;
  const state = (initial) => {
    const index = hook++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], (value) => { slots[index] = value; }];
  };
  let submissions = 0;
  const context = {
    React: { Fragment: 'fragment', createElement: (type, props, ...children) => ({ type, props: props || {}, children }) },
    useState2: state, useApp: () => ({ db, set: () => {}, toast: () => {}, campus: 'primary' }),
    useConfirmedStudentChange: () => ({ submit: (change) => { submissions++; db = change(db); }, error: '', saving: false }),
    window: { __jcmSession: { role: 'Admin' } }, Modal: 'Modal', Field: 'Field', CAMPUSES: [],
    gradesFor: () => ['Grade 1'], campusOfGrade: () => 'primary', TODAY: '2026-01-01', nextId: () => 'JCM-0003',
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  const render = () => { hook = 0; return context.StudentForm({ student: original, onClose: () => {} }); };
  const find = (tree, predicate) => {
    if (!tree || typeof tree !== 'object') return null;
    if (predicate(tree)) return tree;
    for (const child of [...(tree.children || []), tree.props?.footer].flat(Infinity)) {
      const found = find(child, predicate);
      if (found) return found;
    }
    return null;
  };
  let tree = render();
  const admission = () => find(tree, (node) => node.props?.id === 'sf-admission');
  assert.equal(admission().props.value, original.id);
  admission().props.onChange({ target: { value: ' other ' } });
  tree = render();
  find(tree, (node) => node.type === 'button' && node.children.includes('Save changes')).props.onClick();
  tree = render();
  assert.equal(submissions, 0);
  assert.match(find(tree, (node) => node.props?.role === 'alert').children[0], /already in use/);
  admission().props.onChange({ target: { value: ' ADM-42 ' } });
  tree = render();
  find(tree, (node) => node.type === 'button' && node.children.includes('Save changes')).props.onClick();
  assert.equal(db.students[0].id, 'JCM-0001');
  assert.equal(db.students[0].admissionNumber, 'ADM-42');
  assert.equal(db.payments[0].studentId, 'JCM-0001');
  assert.equal(db.attendance.day['JCM-0001'], 'P');
  assert.equal(db.exams[0].marks['JCM-0001'], 75);
});

test('student list numbers the current filtered page and displays admission numbers', () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const source = html.slice(html.indexOf('  function Students()'), html.indexOf('  function ApplicationForm('));
  const student = { id: 'JCM-0011', admissionNumber: 'ADM-11', name: 'Student', grade: 'Grade 1', guardian: 'Parent', campus: 'primary', status: 'Active' };
  const context = {
    React: { Fragment: 'fragment', createElement: (type, props, ...children) => ({ type, props: props || {}, children }) },
    useState2: (value) => [value, () => {}], useMemo: (fn) => fn(),
    useApp: () => ({ d: { students: [student], active: [student], balance: () => 0 }, campus: 'all', openProfile: () => {} }),
    usePaged: (list) => ({ rows: list, offset: 10, pager: null }),
    admissionNumber: (s) => s.admissionNumber || s.id,
    window: { __jcmSession: { role: 'Admin' }, JCMStudentTools: require('../System/jcm-student-tools') },
    CAMPUSES: [{ grades: ['Grade 1'] }],
    sortByName: () => 0, gradesFor: () => [], campusName: () => 'JCM Primary',
    PageHead: 'PageHead', Icon: 'Icon', Empty: 'Empty', Avatar: 'Avatar', Pill: 'Pill', StatusPill: 'StatusPill', ImportWorkbookStudents: 'ImportWorkbookStudents',
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  const tree = context.Students();
  const find = (node, predicate) => {
    if (!node || typeof node !== 'object') return null;
    if (predicate(node)) return node;
    for (const child of (node.children || []).flat(Infinity)) {
      const found = find(child, predicate);
      if (found) return found;
    }
    return null;
  };
  const row = find(tree, (node) => node.type === 'tr' && node.props.key === student.id);
  assert.equal(row.children[0].children[0], 11);
  assert.equal(find(row, (node) => node.type === 'small' && node.props.className === 'mono').children[0], 'ADM-11');
});

test('pagination offsets follow the selected page and clamp after filtering', () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const source = html.slice(html.indexOf('  function usePaged('), html.indexOf('  function Empty('));
  let page = 1;
  const context = {
    useState: () => [page, (value) => { page = value; }], useEffect: () => {},
    React: { createElement: (type, props) => ({ type, props }) }, Pager: 'Pager',
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  let result = context.usePaged(Array.from({ length: 15 }, (_, i) => i), 10, '');
  assert.equal(result.offset, 10);
  assert.equal(result.rows.length, 5);
  assert.equal(result.rows[0], 10);
  result = context.usePaged([1, 2], 10, 'filter');
  assert.equal(result.offset, 0);
  assert.equal(result.rows.length, 2);
});
