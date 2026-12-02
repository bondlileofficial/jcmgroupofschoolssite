const test = require('node:test');
const assert = require('node:assert/strict');
const tools = require('../System/jcm-student-tools');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('import preview skips incomplete, unknown, existing and ambiguous names', () => {
  const rows = [
    { row: 1, forenames: 'Alice', surname: 'Brown', grade: 'grade 1' },
    { row: 2, forenames: 'Beth', surname: 'Jones', grade: 'Grade 2' },
    { row: 3, forenames: 'Chris', surname: 'White', grade: 'Grade 1' },
    { row: 4, forenames: 'Chris', surname: 'White', grade: 'Grade 2' },
    { row: 5, forenames: 'Sam', surname: 'Smith', grade: 'Grade 1' },
    { row: 6, forenames: 'Sam Lee', surname: 'Smith', grade: 'Grade 1' },
    { row: 7, forenames: '', surname: 'Gray', grade: 'Grade 1' },
    { row: 8, forenames: 'Jade', surname: 'Black', grade: 'Invalid' },
    { row: 9, forenames: 'Ben', surname: 'Green', grade: 'Grade 1' },
  ];
  const students = [{ id: 'JCM-0001', name: 'Beth Jones' }, { id: 'JCM-0002', forenames: 'Ben Paul', surname: 'Green', name: 'Ben Paul Green' }];
  const result = tools.preview(rows, students, ['Grade 1', 'Grade 2']);
  assert.equal(result[0].reason, '');
  assert.equal(result[0].grade, 'Grade 1');
  assert.match(result[1].reason, /duplicate/);
  assert.match(result[2].reason, /Duplicate/);
  assert.match(result[4].reason, /Possible duplicate/);
  assert.match(result[6].reason, /Incomplete/);
  assert.match(result[7].reason, /grade/);
  assert.match(result[8].reason, /duplicate/);
  const db = { students, payments: [{ studentId: 'JCM-0001' }] };
  const imported = tools.importStudents(db, result, () => 'JCM-0003');
  assert.equal(imported.students.length, 3);
  assert.deepEqual(imported.students[2], {
    id: 'JCM-0003', name: 'Alice Brown', forenames: 'Alice', surname: 'Brown',
    grade: 'Grade 1', campus: 'primary', gender: '', dob: '', guardian: '', phone: '', address: '', enrolled: '', status: 'Active',
  });
  assert.equal(imported.payments, db.payments);
  assert.equal(db.students.length, 2);
  assert.ok(tools.preview(rows, imported.students, ['Grade 1', 'Grade 2'])[0].reason);
});

test('default ordering and filters use grade, gender, surname and current balance', () => {
  const students = [
    { id: '1', name: 'Amy Zebra', surname: 'Zebra', grade: 'Grade 1', gender: 'Female', guardian: 'John Parent', phone: '077 123', status: 'Active' },
    { id: '2', name: 'Adam Alpha', surname: 'Alpha', grade: 'Grade 1', gender: 'Male', guardian: 'Mary', phone: '088', status: 'Active' },
    { id: '3', name: 'Zoe Apple', surname: 'Apple', grade: 'Grade 1', gender: 'Female', guardian: 'Jane', phone: '099', status: 'Active' },
    { id: '4', name: 'A Name', surname: 'Name', grade: 'Grade 2', gender: '', status: 'Active' },
  ];
  const balance = (student) => student.id === '1' ? 50 : 0;
  const base = { query: '', field: 'all', grade: '', status: '', owing: '', sort: 'grade' };
  const run = (options) => tools.filterSort(students, { ...base, ...options }, ['Grade 1', 'Grade 2'], balance).map((s) => s.id);
  assert.deepEqual(run({}), ['3', '1', '2', '4']);
  assert.deepEqual(run({ field: 'surname', query: 'zeb' }), ['1']);
  assert.deepEqual(run({ field: 'name', query: 'zoe' }), ['3']);
  assert.deepEqual(run({ field: 'parent', query: 'john' }), ['1']);
  assert.deepEqual(run({ field: 'phone', query: '077' }), ['1']);
  assert.deepEqual(run({ owing: 'owing' }), ['1']);
  assert.deepEqual(run({ owing: 'clear' }), ['3', '2', '4']);
  assert.deepEqual(run({ sort: 'surname' }), ['2', '3', '4', '1']);
  assert.deepEqual(run({ sort: 'owing' })[0], '1');
});

test('workbook import waits for review, checks shared changes and submits once', async () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const source = html.slice(html.indexOf('  function ImportWorkbookStudents()'), html.indexOf('  function Students()'));
  let db = { students: [], payments: [] };
  let remote = { payments: [], students: [] };
  let submitted = 0;
  const slots = [];
  let hook = 0;
  const state = (initial) => {
    const index = hook++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], (value) => { slots[index] = value; }];
  };
  const status = { enabled: true, hydrated: true, client: { auth: { getSession: async () => ({ data: { session: { access_token: 'test' } } }) } }, loadState: async () => remote };
  const context = {
    React: { Fragment: 'fragment', useState: state, createElement: (type, props, ...children) => ({ type, props: props || {}, children }) },
    useApp: () => ({ db, set: () => {}, toast: () => {} }),
    useConfirmedStudentChange: () => ({ pending: false, saving: false, error: '', submit: (fn, callback) => { submitted++; db = fn(db); callback(); } }),
    window: { jcmSupabaseReady: Promise.resolve(status), JCMStudentTools: tools },
    fetch: async () => ({ ok: true, json: async () => ({ year: 2026, rows: [{ row: 2, forenames: 'Alice', surname: 'Brown', grade: 'Grade 1' }] }) }),
    CAMPUSES: [{ grades: ['Grade 1'] }], YEAR: 2026, nextId: () => 'JCM-0001', Modal: 'Modal',
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  const render = () => { hook = 0; return context.ImportWorkbookStudents(); };
  const find = (node, predicate) => {
    if (!node || typeof node !== 'object') return null;
    if (predicate(node)) return node;
    for (const child of [...(node.children || []), node.props?.footer].flat(Infinity)) {
      const result = find(child, predicate);
      if (result) return result;
    }
    return null;
  };
  let tree = render();
  await find(tree, (n) => n.type === 'button' && n.children.includes('Import workbook learners')).props.onClick();
  assert.equal(submitted, 0);
  tree = render();
  assert.ok(find(tree, (n) => n.type === 'Modal'));
  remote = { students: [{ id: 'elsewhere' }], payments: [] };
  await find(tree, (n) => n.type === 'button' && n.children.includes('Add reviewed learners')).props.onClick();
  assert.equal(submitted, 0);
  tree = render();
  assert.match(find(tree, (n) => n.props.role === 'alert').children[0], /Shared records changed/);
  remote = { payments: [], students: [] };
  await find(tree, (n) => n.type === 'button' && n.children.includes('Add reviewed learners')).props.onClick();
  assert.equal(submitted, 1);
  assert.equal(db.students[0].name, 'Alice Brown');
});
