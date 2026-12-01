const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('student changes wait for Supabase confirmation and retry without duplication', async () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const start = html.indexOf('  function useConfirmedStudentChange(db, set) {');
  const end = html.indexOf('  function StudentForm(', start);
  assert.ok(start >= 0 && end > start);
  const slots = [];
  let hook = 0;
  let effects = [];
  let db = { students: [] };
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
    const result = context.useConfirmedStudentChange(db, (fn) => { db = fn(db); });
    effects.forEach((effect) => effect());
    return result;
  };
  let confirmations = 0;
  let state = render();
  state.submit((previous) => ({ ...previous, students: [...previous.students, { id: 'one' }] }), () => confirmations++);
  state = render();
  assert.equal(state.saving, true);
  await new Promise((resolve) => setImmediate(resolve));
  state = render();
  assert.match(state.error, /not been confirmed.*offline/i);
  assert.equal(confirmations, 0);
  assert.equal(db.students.length, 1);
  assert.match(notices[0], /not been confirmed/);
  fail = false;
  state.submit(() => { throw new Error('retry must not reapply'); }, () => {});
  render();
  await new Promise((resolve) => setImmediate(resolve));
  state = render();
  assert.equal(confirmations, 1);
  assert.equal(state.error, '');
  assert.equal(db.students.length, 1);
  assert.equal(saved[0].students[0].id, 'one');
});

test('student changes are blocked until the shared database is hydrated', () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const start = html.indexOf('  function useConfirmedStudentChange(db, set) {');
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
