const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { cropRect, MAX_FILE_SIZE, OUTPUT_SIZE } = require('../System/jcm-profile-picture');

test('crop positions and zoom remain within the original image', () => {
  assert.deepEqual(cropRect(800, 400, 1, 50, 50), { x: 200, y: 0, side: 400 });
  assert.deepEqual(cropRect(400, 800, 2, 100, 100), { x: 200, y: 600, side: 200 });
  assert.deepEqual(cropRect(800, 400, 4, 0, 0), { x: 0, y: 0, side: 100 });
  assert.equal(OUTPUT_SIZE, 256);
});

function setup() {
  const notices = [];
  const writes = [];
  const draws = [];
  const elements = {};
  const logo = { style: {} };
  const avatar = {
    image: null,
    querySelector: (selector) => selector === 'svg' ? logo : avatar.image,
    appendChild: (image) => { avatar.image = image; },
  };
  function element() {
    const listeners = {};
    return {
      style: {}, dataset: {}, disabled: false, textContent: '', value: '', files: [],
      addEventListener: (type, handler) => { listeners[type] = handler; },
      fire: (type, event = {}) => listeners[type](event),
      focus() {}, remove() { this.removed = true; },
    };
  }
  const selectors = ['#jcm-profile-file', '#jcm-profile-preview', '#jcm-profile-zoom', '#jcm-profile-x', '#jcm-profile-y', '.jcm-profile-error', '.jcm-profile-save', '.jcm-profile-cancel'];
  const panel = element();
  for (const selector of selectors) elements[selector] = element();
  elements['#jcm-profile-zoom'].value = '1';
  elements['#jcm-profile-x'].value = elements['#jcm-profile-y'].value = '50';
  elements['#jcm-profile-preview'].getContext = () => ({ drawImage: (...args) => draws.push(args), clearRect() {} });
  elements['#jcm-profile-preview'].toDataURL = () => 'data:image/jpeg;base64,cGljdHVyZQ==';
  panel.querySelector = (selector) => elements[selector];
  const document = {
    body: { appendChild() {} },
    createElement: (tag) => {
      if (tag === 'div') return panel;
      if (tag === 'img') return { getAttribute() { return this.src || null; }, remove() { avatar.image = null; } };
      return element();
    },
    querySelector: (selector) => selector === '.jcm-brand-picture' ? avatar : null,
    getElementById: (id) => elements[id],
  };
  let saved = null;
  let failWrite = false;
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'user-1' } } } }) },
    from: (table) => {
      assert.equal(table, 'jcm_user_profiles');
      return {
        select: () => ({ eq: (column, id) => {
          assert.equal(column, 'user_id');
          assert.equal(id, 'user-1');
          return { maybeSingle: async () => ({ data: saved ? { picture: saved } : null, error: null }) };
        } }),
        upsert: async (value) => {
          writes.push(value);
          if (failWrite) return { error: new Error('Database unavailable') };
          saved = value.picture;
          return { error: null };
        },
      };
    },
  };
  class Image {
    constructor() { this.naturalWidth = 800; this.naturalHeight = 400; }
    set src(value) { this.onload(); }
  }
  const window = { jcmSupabaseReady: Promise.resolve({ enabled: true, client }), jcmShowSyncNotice: (...args) => notices.push(args) };
  const context = { window, document, Image, URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} }, console };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../System/jcm-profile-picture.js'), 'utf8'), context);
  return { window, client, elements, avatar, logo, panel, writes, draws, notices, fail: () => { failWrite = true; } };
}

test('user crops and saves an image to their own Supabase profile and reloads it', async () => {
  const app = setup();
  await app.window.jcmProfilePicture.load();
  app.window.jcmProfilePicture.open();
  const file = app.elements['#jcm-profile-file'];
  file.files = [{ type: 'image/png', size: 1024 }];
  file.fire('change');
  assert.equal(app.elements['.jcm-profile-save'].disabled, false);
  app.elements['#jcm-profile-zoom'].value = '2';
  app.elements['#jcm-profile-x'].value = '100';
  app.elements['#jcm-profile-zoom'].fire('input');
  assert.deepEqual(app.draws.at(-1).slice(1), [600, 100, 200, 200, 0, 0, 256, 256]);
  await app.elements['.jcm-profile-save'].fire('click');
  assert.equal(app.writes[0].user_id, 'user-1');
  assert.match(app.writes[0].picture, /^data:image\/jpeg;base64,/);
  assert.equal(app.panel.removed, true);
  assert.equal(app.avatar.image.src, app.writes[0].picture);
  assert.equal(app.logo.style.display, 'none');
  assert.match(app.notices.at(-1)[0], /saved to Supabase/);
  await app.window.jcmProfilePicture.load();
  assert.equal(app.avatar.image.src, app.writes[0].picture);
  app.window.jcmProfilePicture.clear();
  assert.equal(app.avatar.image, null);
  assert.equal(app.logo.style.display, '');
});

test('invalid images and database errors do not report a successful save', async () => {
  const app = setup();
  app.window.jcmProfilePicture.open();
  const file = app.elements['#jcm-profile-file'];
  file.files = [{ type: 'image/gif', size: 10 }];
  file.fire('change');
  assert.match(app.elements['.jcm-profile-error'].textContent, /JPEG, PNG or WebP/);
  file.files = [{ type: 'image/jpeg', size: MAX_FILE_SIZE + 1 }];
  file.fire('change');
  assert.match(app.elements['.jcm-profile-error'].textContent, /8 MB/);
  file.files = [{ type: 'image/jpeg', size: 10 }];
  file.fire('change');
  app.fail();
  await app.elements['.jcm-profile-save'].fire('click');
  assert.match(app.elements['.jcm-profile-error'].textContent, /Database unavailable/);
  assert.equal(app.panel.removed, undefined);
  assert.equal(app.notices.length, 0);
});

test('profile schema restricts reads and writes to the authenticated owner', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../supabase-profile-pictures.sql'), 'utf8');
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /for select to authenticated using \(auth\.uid\(\) = user_id\)/i);
  assert.match(sql, /for insert to authenticated with check \(auth\.uid\(\) = user_id\)/i);
  assert.match(sql, /for update to authenticated using \(auth\.uid\(\) = user_id\) with check \(auth\.uid\(\) = user_id\)/i);
});

test('all roles see profile settings, but only admins and directors see school settings', () => {
  const html = fs.readFileSync(path.join(__dirname, '../System/jcm-school-system.html'), 'utf8');
  const source = html.slice(html.indexOf('  function Prefs()'), html.indexOf('  // Keep the standalone fees page'));
  let opened = 0;
  const context = {
    React: { Fragment: 'fragment', createElement: (type, props, ...children) => ({ type, props: props || {}, children }) },
    useState4: (value) => [value, () => {}],
    useApp: () => ({ db: { school: { name: 'JCM' } }, theme: 'system' }),
    window: { __jcmSession: { role: 'Teacher' }, jcmProfilePicture: { open: () => opened++ } },
    PageHead: 'PageHead', Field: 'Field',
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  const nodes = (node) => !node || typeof node !== 'object' ? [] : [node, ...(node.children || []).flat(Infinity).flatMap(nodes)];
  for (const role of ['Student', 'Teacher', 'Principal', 'Bursar', 'Admin', 'Director']) {
    context.window.__jcmSession.role = role;
    const tree = nodes(context.Prefs());
    const upload = tree.find((node) => node.props.id === 'jcm-profile-button');
    assert.ok(upload, `${role} must see the upload button`);
    upload.props.onClick();
    const school = tree.some((node) => node.type === 'h2' && node.children.includes('School'));
    assert.equal(school, ['Admin', 'Director'].includes(role), `${role} school settings`);
  }
  assert.equal(opened, 6);
  assert.match(html, /if \(!allow\.includes\("Settings"\)\) allow\.push\("Settings"\)/);
});
