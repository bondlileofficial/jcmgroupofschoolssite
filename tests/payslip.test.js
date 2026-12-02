const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const payslip = require('../System/jcm-payslip');
const { jsPDF } = require('jspdf');

test('payroll snapshots preserve recorded details and reject invalid salaries', () => {
  const member = { id: 'STF-001', name: 'Example Staff', role: 'Teacher', campus: 'primary', salary: 500 };
  const [entry] = payslip.snapshot([member], 'JCM');
  member.salary = 900;
  assert.equal(entry.salary, 500);
  assert.equal(entry.role, 'Teacher');
  assert.throws(() => payslip.snapshot([{ ...member, salary: '' }], 'JCM'), /Invalid salary/);
  assert.throws(() => payslip.snapshot([], 'JCM'), /No active staff/);
});

test('payslip downloads a valid PDF with recorded salary and no invented net pay', () => {
  const entry = payslip.snapshot([{ id: 'STF-001', name: 'Example Staff', role: 'Teacher', campus: 'primary', salary: 500 }], 'JCM')[0];
  const payroll = { month: '2026-03', date: '2026-03-25', entries: [entry] };
  let output;
  let filename;
  function Pdf() {
    const pdf = new jsPDF();
    pdf.save = (name) => { filename = name; output = pdf.output(); };
    return pdf;
  }
  payslip.download(Pdf, payroll, entry, () => 'JCM Primary');
  assert.equal(filename, 'payslip-STF-001-2026-03.pdf');
  assert.match(output, /^%PDF-/);
  assert.match(output, /Example Staff/);
  assert.match(output, /\$500\.00/);
  assert.match(output, /Deductions, allowances and net pay are not recorded/);
  assert.throws(() => payslip.download(Pdf, { month: '2026-01' }, entry, () => ''), /No saved payslip/);
  assert.throws(() => payslip.download(null, payroll, entry, () => ''), /PDF library/);
});

test('payroll snapshots power downloads and legacy payrolls do not show downloads', () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const source = html.slice(html.indexOf('  function Payroll()'), html.indexOf('  function HR()'));
  const member = { id: 'STF-001', name: 'Example', role: 'Teacher', campus: 'primary', status: 'Active', salary: 500 };
  let db = { school: { name: 'JCM' }, staff: [member], payrolls: [], expenses: [] };
  let context;
  const state = (initial) => [initial, () => {}];
  const createElement = (type, props, ...children) => ({ type, props: props || {}, children });
  let download;
  context = {
    React: { Fragment: 'fragment', createElement }, useState4: state,
    useApp: () => ({ db, d: { staff: db.staff, inC: () => true }, set: (fn) => { db = fn(db); }, toast: () => {} }),
    window: { __jcmSession: { role: 'Admin' }, JCMPayslip: { ...payslip, download: (...args) => { download = args; } }, jspdf: { jsPDF } },
    YEAR: 2026, TODAY: '2026-01-15', CAMPUSES: [{ id: 'primary', name: 'JCM Primary' }],
    MONTHS_LONG: ['January'], pad: (n) => String(n).padStart(2, '0'), campusName: () => 'JCM Primary',
    nextId: () => 'EXP-001', money: (n) => `$${n}`, sortByName3: (a, b) => a.name.localeCompare(b.name), Pill: 'Pill', Avatar: 'Avatar',
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  const find = (node, predicate) => {
    if (!node || typeof node !== 'object') return null;
    if (predicate(node)) return node;
    for (const child of (node.children || []).flat(Infinity)) {
      const found = find(child, predicate);
      if (found) return found;
    }
    return null;
  };
  let tree = context.Payroll();
  find(tree, (n) => n.type === 'button' && n.children.includes('Run payroll - ')).props.onClick();
  assert.equal(db.payrolls[0].entries[0].salary, 500);
  assert.equal(db.expenses[0].amount, 500);
  db.staff[0].salary = 900;
  tree = context.Payroll();
  find(tree, (n) => n.props['aria-label'] === 'Download payslip for Example').props.onClick();
  assert.equal(download[2].salary, 500);
  db.payrolls[0] = { month: '2026-01', date: '2026-01-15' };
  tree = context.Payroll();
  assert.equal(find(tree, (n) => n.props['aria-label'] === 'Download payslip for Example'), null);
  assert.ok(find(tree, (n) => n.children.includes('Payslips unavailable: this payroll has no saved individual salaries.')));
});
