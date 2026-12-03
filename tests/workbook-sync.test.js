const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const ExcelJS = require('exceljs');
const { handler, parseWorkbook } = require('../netlify/functions/workbook-sync');
const sync = require('../System/jcm-workbook-sync');

async function fixture() {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('2026 Fees');
  for (const [column, heading] of Object.entries({ 1: 'SURNAME', 2: 'FORENAMES', 4: 'GRADE', 6: 'Fees: Suppose To Pay', 7: 'Fees: Term 1', 13: 'French: Term 1', 19: 'Swimming: Term 1', 24: 'Total Fees Owing', 25: 'Total French Owing', 26: 'Total Swimming Owing' })) sheet.getRow(1).getCell(Number(column)).value = heading;
  const row = sheet.getRow(2);
  row.getCell(1).value = 'Example';
  row.getCell(2).value = 'Student';
  row.getCell(4).value = 'Grade 1';
  row.getCell(6).value = 100;
  row.getCell(7).value = 25;
  row.getCell(8).value = 30;
  row.getCell(9).value = 5;
  row.getCell(10).value = { formula: 'F2-SUM(G2:I2)', result: 40 };
  row.getCell(24).value = 55;
  row.getCell(12).value = 20;
  row.getCell(13).value = 10;
  row.getCell(16).value = { formula: 'L2-SUM(M2:O2)', result: 10 };
  row.getCell(25).value = 15;
  row.getCell(18).value = { formula: 'IF(C6="Term 1",24,8)', result: 24 };
  row.getCell(19).value = 4;
  row.getCell(22).value = { formula: 'R2-SUM(S2:U2)', result: 20 };
  row.getCell(26).value = 30;
  const inconsistent = sheet.getRow(3);
  inconsistent.getCell(1).value = 'Other';
  inconsistent.getCell(2).value = 'Learner';
  inconsistent.getCell(6).value = 100;
  inconsistent.getCell(7).value = 10;
  inconsistent.getCell(10).value = { sharedFormula: 'J2', result: 80 };
  inconsistent.getCell(24).value = { formula: 'J3' };
  const missingCache = sheet.getRow(4);
  missingCache.getCell(1).value = 'No Cache';
  missingCache.getCell(2).value = 'Learner';
  missingCache.getCell(6).value = 100;
  missingCache.getCell(7).value = { formula: '5+5' };
  missingCache.getCell(10).value = 100;
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

test('workbook parser validates balances, cached formulas and cross-row activity formulas', async () => {
  const rows = await parseWorkbook(await fixture());
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0].fees, { charge: 100, payments: [25, 30, 5], balance: 55 });
  assert.deepEqual(rows[0].french, { charge: 20, payments: [10, 0, 0], balance: 15 });
  assert.deepEqual(rows[0].swimming, { charge: null, payments: [4, 0, 0], balance: null });
  assert.deepEqual(rows[1].fees, { charge: 100, payments: [10, 0, 0], balance: null });
  assert.deepEqual(rows[2].fees, { charge: 100, payments: null, balance: null });
});

test('uncached owing formulas are calculated only for recognized same-row formulas', async () => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await fixture());
  const sheet = workbook.getWorksheet('2026 Fees');
  const row = sheet.getRow(2);
  row.getCell(18).value = { formula: 'IF(C2="Term 1",24,8)', result: 24 };
  row.getCell(10).value = { formula: 'F2-(SUM(G2:I2))' };
  row.getCell(16).value = { formula: 'IF(L2="","",L2-SUM(M2:O2))' };
  row.getCell(22).value = { formula: 'IF(R2="","",R2-SUM(S2:U2))' };
  row.getCell(24).value = { formula: 'J2' };
  row.getCell(25).value = { formula: 'P2' };
  row.getCell(26).value = { formula: 'V2' };
  const rows = await parseWorkbook(Buffer.from(await workbook.xlsx.writeBuffer()));
  assert.deepEqual(rows[0].fees, { charge: 100, payments: [25, 30, 5], balance: 40, balanceCalculated: true });
  assert.deepEqual(rows[0].french, { charge: 20, payments: [10, 0, 0], balance: 10, balanceCalculated: true });
  assert.deepEqual(rows[0].swimming, { charge: 24, payments: [4, 0, 0], balance: 20, balanceCalculated: true });
  assert.match(sync.preview(rows, [{ name: 'Student Example' }])[0].warnings.join('; '), /calculated from workbook formula/);
  row.getCell(24).value = { formula: 'J3' };
  row.getCell(16).value = { formula: 'L2-SUM(M3:O3)' };
  row.getCell(18).value = { formula: 'IF(C6="Term 1",24,8)', result: 24 };
  const unsafe = await parseWorkbook(Buffer.from(await workbook.xlsx.writeBuffer()));
  assert.equal(unsafe[0].fees.balance, null);
  assert.equal(unsafe[0].french.balance, null);
  assert.equal(unsafe[0].swimming.balance, null);
});

test('updating paid amounts preserves an unavailable prior balance and its baseline', () => {
  const student = { id: 'one', name: 'Student Example' };
  const payments = [{ studentId: 'one', year: 2026, term: 1, amount: 10 }];
  const db = { students: [student], payments, activities: [], workbookSummaries: {
    one: { year: 2026, fees: { charge: 100, payments: [20, 0, 0], balance: 80, baseline: [5, 0, 0] } },
  } };
  const rows = [{ forenames: 'Student', surname: 'Example', fees: { charge: 100, payments: [30, 0, 0], balance: null } }];
  const result = sync.apply(db, sync.preview(rows, db.students), 2026, 'now');
  assert.deepEqual(result.workbookSummaries.one.fees.baseline, [10, 0, 0]);
  assert.deepEqual(result.workbookSummaries.one.fees.balanceBaseline, [5, 0, 0]);
  assert.equal(result.workbookSummaries.one.fees.balance, 80);
  assert.deepEqual(result.payments, payments);
});

test('activity term baselines capture local payments at sync time', () => {
  const student = { id: 'one', name: 'Student Example' };
  const db = { students: [student], payments: [], activities: [
    { studentId: 'one', type: 'French', date: '2026-04-20', amount: 5 },
    { studentId: 'one', type: 'French', date: '2026-05-01', amount: 8 },
    { studentId: 'one', type: 'French', date: '2026-09-01', amount: 3 },
  ] };
  const row = { forenames: 'Student', surname: 'Example', french: { charge: 100, payments: [10, 20, 30], balance: 40 } };
  const result = sync.apply(db, sync.preview([row], db.students), 2026, 'now');
  assert.deepEqual(result.workbookSummaries.one.French.termBaseline, [5, 8, 3]);
  assert.equal(result.workbookSummaries.one.French.baseline, 16);
  assert.deepEqual(result.activities, db.activities);
});

test('review skips ambiguous matches and preserves local payment history', () => {
  const totals = { charge: 100, payments: [25, 30, 5], balance: 40 };
  const rows = [
    { row: 2, forenames: 'Student', surname: 'Example', fees: totals, french: null, swimming: null },
    { row: 3, forenames: 'Duplicate', surname: 'Name', fees: totals },
    { row: 4, forenames: 'Duplicate', surname: 'Name', fees: totals },
    { row: 5, forenames: 'Missing', surname: 'Person', fees: totals },
  ];
  const students = [{ id: 'one', name: 'Student Example' }, { id: 'two', name: 'Duplicate Name' }];
  const payments = [{ id: 'receipt', studentId: 'one', year: 2026, term: 1, amount: 10 }];
  const items = sync.preview(rows, students);
  assert.equal(items[0].student.id, 'one');
  assert.match(items[1].reason, /duplicate/i);
  assert.match(items[3].reason, /not found/i);
  const db = { students, payments, activities: [] };
  const updated = sync.apply(db, items, 2026, '2026-01-01');
  assert.deepEqual(updated.payments, payments);
  assert.deepEqual(updated.workbookSummaries.one.fees.baseline, [10, 0, 0]);
  assert.equal(updated.workbookSummaries.two, undefined);
  assert.deepEqual(sync.termTotals([...payments, { studentId: 'one', year: 2026, term: 1, amount: 5 }], 'one', 2026), [15, 0, 0]);
});

test('manual matches are explicit, persistent and cannot reuse a learner', () => {
  const rows = [
    { forenames: 'Alex', surname: 'Smith', fees: { charge: 100, payments: [25, 0, 0], balance: 75 } },
    { forenames: 'Jordan', surname: 'Jones', fees: { charge: 100, payments: [50, 0, 0], balance: 50 } },
  ];
  const students = [{ id: 'one', name: 'Alexander Smith' }, { id: 'two', name: 'Jordan Jones' }];
  const mappings = { 'alex smith': 'one' };
  const items = sync.preview(rows, students, mappings);
  assert.equal(items[0].student.id, 'one');
  assert.equal(items[0].manual, true);
  assert.equal(items[1].student.id, 'two');
  const updated = sync.apply({ students, payments: [], activities: [], workbookMatches: mappings }, items, 2026, 'now');
  assert.equal(updated.workbookSummaries.one.fees.balance, 75);
  assert.equal(sync.preview(rows, students, updated.workbookMatches)[0].student.id, 'one');
  const conflict = sync.preview(rows, students, { 'alex smith': 'two' });
  assert.equal(conflict[0].student, null);
  assert.equal(conflict[1].student, null);
  assert.match(conflict[0].reason, /multiple workbook rows/);
  assert.match(sync.preview(rows, students, { 'alex smith': 'missing' })[0].reason, /no longer exists/);
  const duplicates = sync.preview([rows[0], rows[0]], students, mappings);
  assert.ok(duplicates.every((item) => item.student === null && /Duplicate/.test(item.reason)));
});

test('workbook endpoint requires administrator access and returns authorized data', async () => {
  const originalFetch = global.fetch;
  const originalCredentials = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({ type: 'service_account', client_email: 'test@example.test', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  const bytes = await fixture();
  let role = 'Teacher';
  let providerCalls = 0;
  global.fetch = async (url) => {
    if (String(url).includes('/auth/v1/user')) return new Response(JSON.stringify({ app_metadata: { role } }), { status: 200 });
    providerCalls++;
    if (String(url).includes('oauth2.googleapis.com')) return new Response(JSON.stringify({ access_token: 'fake-token' }), { status: 200 });
    return new Response(bytes, { status: 200 });
  };
  try {
    assert.equal((await handler({ httpMethod: 'POST', headers: {} })).statusCode, 401);
    const request = { httpMethod: 'POST', headers: { authorization: 'Bearer session' } };
    assert.equal((await handler(request)).statusCode, 403);
    assert.equal(providerCalls, 0);
    role = 'Admin';
    const response = await handler(request);
    assert.equal(response.statusCode, 200);
    assert.equal(JSON.parse(response.body).rows.length, 3);
    assert.equal(providerCalls, 2);
  } finally {
    global.fetch = originalFetch;
    if (originalCredentials === undefined) delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
    else process.env.GOOGLE_SERVICE_ACCOUNT_JSON = originalCredentials;
  }
});
