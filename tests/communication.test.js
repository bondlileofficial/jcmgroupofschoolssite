const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('communication sends, saves before refresh, and shows provider delivery status', async () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const start = html.indexOf('  function Communication() {');
  const end = html.indexOf('\n  // src/pages3.jsx', start);
  assert.ok(start >= 0 && end > start);
  const slots = [];
  let hook = 0;
  let effects = [];
  let db = { messages: [] };
  const state = (initial) => {
    const index = hook++;
    if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
    return [slots[index], (value) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
  };
  const ref = (initial) => {
    const index = hook++;
    if (!(index in slots)) slots[index] = { current: initial };
    return slots[index];
  };
  const useEffect = (callback, deps) => {
    const index = hook++;
    const previous = slots[index];
    if (!previous || deps.some((item, i) => item !== previous[i])) effects.push(callback);
    slots[index] = deps;
  };
  const storage = new Map();
  const events = [];
  const fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    if (url.endsWith('send-sms')) {
      events.push('send');
      return { ok: true, json: async () => ({ results: body.recipients.map((recipient) => ({ recipient, status: 'accepted', providerId: 'message-id' })) }) };
    }
    events.push('check');
    return { ok: true, json: async () => ({ results: body.ids.map((id) => ({ id, status: 'Delivered' })) }) };
  };
  const status = {
    enabled: true,
    client: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) } },
    flushState: async (value) => { assert.equal(value.messages.length, 1); events.push('save'); },
  };
  const context = {
    React: { Fragment: 'fragment', useRef: ref, createElement: (type, props, ...children) => ({ type, props: props || {}, children }) },
    useState3: state, useEffect3: useEffect, useMemo2: (callback) => callback(),
    useApp: () => ({ db, d: { active: [{ name: 'Parent', phone: '263771234567' }], owing: [], staff: [] },
      set: (fn) => { db = fn(db); }, toast: (message) => events.push(message) }),
    window: { jcmSupabaseReady: Promise.resolve(status) }, fetch,
    sessionStorage: { getItem: (key) => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) },
    location: { hash: '', reload: () => events.push('reload') },
    CAMPUSES: [], ALL_GRADES: [], TEMPLATES: { '': ['', ''] }, TODAY: '2026-01-01',
    nextId: () => 'MSG-001', usePaged: (items) => ({ rows: items, pager: null }),
    PageHead: 'PageHead', Empty: 'Empty', Field: 'Field', Icon: 'Icon', Pill: 'Pill', Modal: 'Modal',
    fmtShort: (value) => value, fmtDate: (value) => value, console,
  };
  vm.createContext(context);
  vm.runInContext(html.slice(start, end), context);
  const render = () => { hook = 0; effects = []; return context.Communication(); };
  const find = (node, predicate) => {
    if (!node || typeof node !== 'object') return null;
    if (predicate(node)) return node;
    for (const child of node.children || []) {
      if (Array.isArray(child)) {
        for (const item of child) { const result = find(item, predicate); if (result) return result; }
      } else {
        const result = find(child, predicate); if (result) return result;
      }
    }
    return null;
  };
  let tree = render();
  find(tree, (node) => node.props.id === 'msg-body').props.onChange({ target: { value: 'Hello' } });
  tree = render();
  const button = find(tree, (node) => node.type === 'button' && node.props.onClick?.name === 'send');
  assert.ok(button && !button.props.disabled);
  await button.props.onClick();
  assert.equal(db.messages[0].recipientDetails[0].providerId, 'message-id');
  render();
  effects.forEach((effect) => effect());
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events.slice(0, 3), ['send', 'save', 'reload']);
  assert.ok(storage.has('jcm-sms-result'));

  slots.length = 0;
  render();
  effects.forEach((effect) => effect());
  tree = render();
  effects.forEach((effect) => effect());
  await new Promise((resolve) => setImmediate(resolve));
  tree = render();
  assert.ok(events.includes('Message has been sent.'));
  assert.ok(events.includes('check'));
  assert.equal(db.messages[0].recipientDetails[0].deliveryStatus, 'Delivered');
  assert.ok(find(tree, (node) => node.type === 'Pill' && node.children.includes('Delivered')));

  slots.length = 0;
  storage.clear();
  events.length = 0;
  db = { messages: [] };
  status.flushState = async () => { events.push('save failed'); throw new Error('database unavailable'); };
  tree = render();
  find(tree, (node) => node.props.id === 'msg-body').props.onChange({ target: { value: 'Hello' } });
  tree = render();
  await find(tree, (node) => node.type === 'button' && node.props.onClick?.name === 'send').props.onClick();
  render();
  effects.forEach((effect) => effect());
  await new Promise((resolve) => setImmediate(resolve));
  tree = render();
  assert.deepEqual(events, ['send', 'save failed']);
  assert.ok(find(tree, (node) => node.props.role === 'alert' && node.children.some((child) => typeof child === 'string' && child.includes('page was not refreshed'))));
});
