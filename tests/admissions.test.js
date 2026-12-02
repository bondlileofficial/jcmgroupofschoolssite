const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
const find = (node, predicate) => {
  if (!node || typeof node !== 'object') return null;
  if (predicate(node)) return node;
  for (const child of [...(node.children || []), node.props?.footer].flat(Infinity)) {
    const result = find(child, predicate);
    if (result) return result;
  }
  return null;
};

test('application records the chosen date and grade starting year', () => {
  const slots = [];
  let hook = 0;
  let db = { apps: [] };
  const context = {
    React: { Fragment: 'fragment', createElement: (type, props, ...children) => ({ type, props: props || {}, children }) },
    useState2: (value) => {
      const index = hook++;
      if (!(index in slots)) slots[index] = value;
      return [slots[index], (next) => { slots[index] = next; }];
    },
    useApp: () => ({ db, set: (change) => { db = change(db); }, toast: () => {} }),
    TODAY: '2026-12-02', YEAR: 2026, nextId: () => 'APP-0001', campusOfGrade: () => 'primary',
    Modal: 'Modal', Field: 'Field', GradeOptions: 'GradeOptions',
  };
  vm.createContext(context);
  vm.runInContext(html.slice(html.indexOf('  function ApplicationForm('), html.indexOf('  function Admissions()')), context);
  const render = () => { hook = 0; return context.ApplicationForm({ onClose: () => {} }); };
  let tree = render();
  assert.equal(find(tree, (n) => n.props.id === 'ap-date').props.value, '2026-12-02');
  assert.equal(find(tree, (n) => n.props.id === 'ap-start-year').props.value, '2026');
  for (const [id, value] of [['ap-name', 'Test Learner'], ['ap-dob', '2018-01-01'], ['ap-guardian', 'Parent'], ['ap-phone', '0771234567'], ['ap-date', '2026-11-15'], ['ap-start-year', '2027']]) {
    find(tree, (n) => n.props.id === id).props.onChange({ target: { value } });
    tree = render();
  }
  const save = () => find(tree, (n) => n.type === 'button' && n.children.includes('Submit application')).props.onClick();
  find(tree, (n) => n.props.id === 'ap-start-year').props.onChange({ target: { value: '' } });
  tree = render();
  save();
  assert.equal(db.apps.length, 0);
  tree = render();
  assert.match(find(tree, (n) => n.props.className === 'err').children[0], /starting year/);
  find(tree, (n) => n.props.id === 'ap-start-year').props.onChange({ target: { value: '2027' } });
  tree = render();
  save();
  assert.equal(db.apps[0].date, '2026-11-15');
  assert.equal(db.apps[0].startYear, 2027);
  assert.equal(db.apps[0].program, 'Grade 1');
});

test('admissions displays the application year and preserves it when confirmed', () => {
  const application = { id: 'APP-1', name: 'Learner', guardian: 'Parent', phone: '077', program: 'Grade 1', campus: 'primary', date: '2026-11-15', startYear: 2027, status: 'Pending', studentId: null };
  let db = { apps: [application], students: [] };
  const context = {
    React: { Fragment: 'fragment', createElement: (type, props, ...children) => ({ type, props: props || {}, children }) },
    useState2: (v) => [v, () => {}], useApp: () => ({ db, d: { apps: db.apps }, set: (fn) => { db = fn(db); }, toast: () => {}, openProfile: () => {} }),
    usePaged: (list) => ({ rows: list, pager: null }), APP_STATUSES: ['Pending', 'Confirmed'],
    PageHead: 'PageHead', Icon: 'Icon', Empty: 'Empty', Avatar: 'Avatar', ApplicationForm: 'ApplicationForm',
    campusName: () => 'JCM Primary', fmtDate: (d) => d, nextId: () => 'JCM-0001', TODAY: '2026-12-02',
  };
  vm.createContext(context);
  vm.runInContext(html.slice(html.indexOf('  function Admissions()'), html.indexOf('  var CODES')), context);
  let tree = context.Admissions();
  let row = find(tree, (n) => n.type === 'tr' && n.props.key === 'APP-1');
  assert.ok(find(row, (n) => n.type === 'td' && n.children.includes(2027)));
  find(row, (n) => n.type === 'select').props.onChange({ target: { value: 'Confirmed' } });
  assert.equal(db.students[0].startYear, 2027);
  assert.equal(db.students[0].enrolled, '2026-12-02');
  assert.equal(db.apps[0].date, '2026-11-15');
  delete db.apps[0].startYear;
  tree = context.Admissions();
  row = find(tree, (n) => n.type === 'tr' && n.props.key === 'APP-1');
  assert.ok(find(row, (n) => n.type === 'td' && n.children.includes('—')));
});
