const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { create, KEY, LIMIT_MS } = require('../System/jcm-session-limit');

function clock() {
  let time = 1000000, next = 0;
  const timers = new Map();
  return {
    now: () => time,
    set: (fn, delay) => { const id = ++next; timers.set(id, { fn, at: time + delay }); return id; },
    clear: (id) => timers.delete(id),
    advance(ms, run = true) {
      time += ms;
      if (run) {
        for (const [id, timer] of [...timers]) {
          if (timer.at <= time && timers.has(id)) { timers.delete(id); timer.fn(); }
        }
      }
    }
  };
}

function storage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key)
  };
}

test('deadline expires at ten minutes despite activity, reload or delayed timers', () => {
  const time = clock(), store = storage(), events = [];
  const make = () => create(store, time.now, time.set, time.clear, (reason) => events.push(reason));
  const first = make();
  assert.equal(first.start('session-1', true), true);
  time.advance(LIMIT_MS - 1);
  assert.equal(first.check(), true);
  first.stop();
  const restored = make();
  assert.equal(restored.start('session-1', false), true);
  time.advance(1);
  assert.deepEqual(events, ['expired']);
  assert.equal(store.getItem(KEY), null);
  assert.equal(make().start('session-1', false), false);

  assert.equal(first.start('session-2', true), true);
  time.advance(LIMIT_MS + 100, false);
  assert.equal(first.check(), false);
  assert.deepEqual(events, ['expired', 'expired']);
});

test('restoration fails closed and other tabs do not clear a newer session', () => {
  const time = clock(), store = storage(), events = [];
  const first = create(store, time.now, time.set, time.clear, (reason) => events.push(reason));
  const other = create(store, time.now, time.set, time.clear, (reason) => events.push(reason));
  assert.equal(first.start('old', true), true);
  assert.equal(other.start('old', false), true);
  assert.equal(first.start('new', true), true);
  assert.equal(other.check(), false);
  other.clear();
  assert.equal(JSON.parse(store.getItem(KEY)).identity, 'new');
  assert.deepEqual(events, ['changed']);
  first.clear();
  assert.equal(store.getItem(KEY), null);
  store.setItem(KEY, '{broken');
  assert.throws(() => first.start('new', false), /verify/);
});

function dashboard(options = {}) {
  const time = options.time || clock(), localStorage = options.localStorage || storage(), sessionStorage = options.sessionStorage || storage();
  const elements = {};
  const listeners = {};
  const element = () => ({
    value: '', textContent: '', hidden: false, isConnected: true, dataset: {},
    addEventListener(type, fn) { this[type] = fn; },
    replaceChildren() {}, remove() {}
  });
  for (const id of ['jcm-login-form', 'jcm-login', 'jcm-login-error', 'jcm-user', 'jcm-pass', 'jcm-google-btn', 'jcm-signup-link', 'jcm-reset-link']) elements[id] = element();
  const document = {
    hidden: false, head: { appendChild() {} }, body: { appendChild() {} },
    createElement: element,
    getElementById: (id) => elements[id] || null,
    querySelector: (selector) => selector === '.top' ? { appendChild() {} } : null,
    querySelectorAll: () => [],
    addEventListener: (name, fn) => { listeners[name] = fn; }
  };
  const payload = Buffer.from(JSON.stringify({ session_id: 'session-1' })).toString('base64url');
  const user = { id: 'user-1', email: 'user@example.test', user_metadata: options.userMetadata || {}, app_metadata: {} };
  const session = { user, access_token: `header.${payload}.signature` };
  let activeSession = options.session || null, signouts = 0, flushes = 0, googleCallback;
  const status = {
    enabled: options.enabled !== false,
    client: { auth: {
      getSession: async () => ({ data: { session: activeSession }, error: null }),
      signInWithIdToken: async () => { activeSession = session; return { data: { user, session } }; },
      onAuthStateChange(fn) { listeners.auth = fn; }
    } },
    signIn: async () => { activeSession = session; return { data: { user, session } }; },
    signOut: async () => { signouts++; activeSession = null; return { error: options.signOutError || null }; },
    flushQueuedState: async () => { flushes++; },
    loadState: async () => options.sharedState || null,
    loadAccounts: async () => null, loadRequests: async () => null
  };
  const window = {
    JCMSessionLimit: { create, KEY }, jcmSupabase: status, jcmSupabaseReady: Promise.resolve(status),
    jcmRefreshSharedState: async () => {}, dispatchEvent() {},
    addEventListener: (name, fn) => { listeners[name] = fn; },
    google: { accounts: { id: { initialize: (config) => { googleCallback = config.callback; }, renderButton() {} } } }
  };
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const script = html.match(/<script>\s*(\(\(\) => \{\s*const ACCOUNT_KEY[\s\S]*?\}\)\(\);)\s*<\/script>/)[1];
  const FakeDate = class extends Date { static now() { return time.now(); } };
  vm.runInNewContext(script, {
    window, document, localStorage, sessionStorage, location: { protocol: 'https:', hostname: 'example.test', hash: options.hash || '', search: '' },
    console, Date: FakeDate, TextDecoder, Uint8Array, URLSearchParams, atob, Event: class {}, MutationObserver: class {},
    setTimeout: time.set, clearTimeout: time.clear, setInterval() {}
  });
  return { window, elements, listeners, time, localStorage, sessionStorage, session, get signouts() { return signouts; }, get flushes() { return flushes; }, google: () => googleCallback({ credential: 'credential' }) };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('teacher authentication requires an active staff record matching name, class and school', async () => {
  const userMetadata = { name: 'Jordan Teacher', role: 'Teacher', campus: 'primary', className: 'Grade 2' };
  const staffMember = { name: 'Jordan Teacher', dept: 'Teaching', status: 'Active', campus: 'primary', grade: 'Grade 1' };
  const rejected = dashboard({ userMetadata, sharedState: { staff: [staffMember] } });
  await settle();
  rejected.elements['jcm-user'].value = 'user@example.test';
  rejected.elements['jcm-pass'].value = 'password';
  await rejected.elements['jcm-login-form'].submit({ preventDefault() {} });
  await settle();
  assert.equal(rejected.elements['jcm-login'].hidden, false);
  assert.match(rejected.elements['jcm-login-error'].textContent, /Teacher access requires/);
  assert.equal(rejected.window.__jcmSession, null);

  const accepted = dashboard({ userMetadata, sharedState: { staff: [{ ...staffMember, grade: 'Grade 2' }] } });
  await settle();
  accepted.elements['jcm-user'].value = 'user@example.test';
  accepted.elements['jcm-pass'].value = 'password';
  await accepted.elements['jcm-login-form'].submit({ preventDefault() {} });
  await settle();
  assert.equal(accepted.elements['jcm-login'].hidden, true);
  assert.equal(accepted.window.__jcmSession.role, 'Teacher');
});

test('password sign-in, reload, timeout and manual sign-out clear credentials', async () => {
  const app = dashboard();
  await settle();
  app.elements['jcm-user'].value = 'user@example.test';
  app.elements['jcm-pass'].value = 'password';
  await app.elements['jcm-login-form'].submit({ preventDefault() {} });
  assert.equal(app.elements['jcm-login'].hidden, true);
  app.time.advance(LIMIT_MS - 1);
  const restored = dashboard({ time: app.time, localStorage: app.localStorage, sessionStorage: app.sessionStorage, session: app.session });
  await settle();
  assert.equal(restored.elements['jcm-login'].hidden, true);
  restored.elements['jcm-user'].value = 'filled';
  restored.elements['jcm-pass'].value = 'filled';
  app.time.advance(1);
  await settle();
  assert.equal(restored.elements['jcm-login'].hidden, false);
  assert.equal(restored.elements['jcm-user'].value, '');
  assert.equal(restored.elements['jcm-pass'].value, '');
  assert.ok(app.signouts + restored.signouts >= 1);
  assert.ok(app.flushes + restored.flushes >= 1);

  app.elements['jcm-user'].value = 'again';
  app.elements['jcm-pass'].value = 'again';
  await app.window.jcmLogout();
  assert.equal(app.elements['jcm-user'].value, '');
  assert.equal(app.elements['jcm-pass'].value, '');
});

test('Google sign-in uses the same fixed deadline', async () => {
  const app = dashboard();
  await settle();
  app.google();
  await settle();
  assert.equal(app.elements['jcm-login'].hidden, true);
  app.time.advance(LIMIT_MS);
  await settle();
  assert.equal(app.elements['jcm-login'].hidden, false);
  assert.equal(app.signouts, 1);
});

test('expired or missing deadlines are not restored and sign-out errors are shown', async () => {
  const app = dashboard();
  await settle();
  const restored = dashboard({ session: app.session, signOutError: new Error('offline') });
  await settle();
  assert.equal(restored.elements['jcm-login'].hidden, false);
  assert.equal(restored.signouts, 1);
  assert.match(restored.elements['jcm-login-error'].textContent, /server sign-out failed/i);
});

test('password recovery sessions are not treated as dashboard sessions', async () => {
  const app = dashboard();
  await settle();
  const recovery = dashboard({ session: app.session, hash: '#type=recovery' });
  await settle();
  assert.equal(recovery.signouts, 0);
  assert.equal(recovery.elements['jcm-login'].hidden, false);
});

test('all non-Babel inline scripts parse', () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  let count = 0;
  for (const match of html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/type=["']text\/babel/.test(match[1])) continue;
    new vm.Script(match[2]);
    count++;
  }
  assert.ok(count > 0);
});
