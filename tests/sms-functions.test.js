const test = require('node:test');
const assert = require('node:assert/strict');
const { handler: sendSms } = require('../netlify/functions/send-sms');
const { handler: checkStatus } = require('../netlify/functions/sms-status');

const request = (body, authorization = 'Bearer test-session') => ({
  httpMethod: 'POST',
  headers: { authorization },
  body: JSON.stringify(body),
});

test('SMS functions authorize users, validate inputs and report delivery statuses', async () => {
  const originalFetch = global.fetch;
  const originalToken = process.env.SMSX_BEARER_TOKEN;
  process.env.SMSX_BEARER_TOKEN = 'test-token';
  let user = { app_metadata: { role: 'Admin' } };
  let smsCalls = 0;
  let active = 0;
  let peak = 0;
  global.fetch = async (url, options) => {
    const path = String(url);
    if (path.includes('/auth/v1/user')) return new Response(JSON.stringify(user), { status: 200 });
    smsCalls++;
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 2));
    active--;
    if (path.endsWith('/sms/send')) {
      const { recipient } = JSON.parse(options.body);
      if (recipient === '263771234569') throw new Error('test network failure');
      return new Response(JSON.stringify({ data: { uid: `uid-${recipient}` } }), { status: 200 });
    }
    if (path.endsWith('/bad-id')) return new Response('', { status: 404 });
    if (path.endsWith('/unknown-status')) return new Response(JSON.stringify({ data: { customer_status: 'Unexpected' } }), { status: 200 });
    return new Response(JSON.stringify({ data: { customer_status: path.endsWith('/delivered') ? 'Delivered' : 'Enroute' } }), { status: 200 });
  };
  try {
    assert.equal((await checkStatus(request({ ids: ['abc'] }, ''))).statusCode, 401);
    user = { app_metadata: { role: 'Teacher' }, email: 'not-allowed@example.test' };
    assert.equal((await checkStatus(request({ ids: ['abc'] }))).statusCode, 403);
    assert.equal((await sendSms(request({ recipient: '263771234567', message: 'Hi' }))).statusCode, 403);
    user = { app_metadata: { role: 'Admin' } };
    assert.equal((await checkStatus(request({ ids: ['../escape'] }))).statusCode, 400);
    assert.equal((await checkStatus(request({ ids: Array(26).fill('uid') }))).statusCode, 400);
    assert.equal(smsCalls, 0);

    assert.equal((await sendSms(request({ recipient: '263771234567', message: 'Hi' }))).statusCode, 200);
    const invalid = await sendSms(request({ recipients: Array.from({ length: 101 }, (_, i) => `263771${String(i).padStart(6, '0')}`), message: 'Hi' }));
    assert.equal(invalid.statusCode, 400);
    const sent = await sendSms(request({ recipients: ['263771234567', '263771234568'], message: 'Hi' }));
    assert.equal(sent.statusCode, 200);
    assert.deepEqual(JSON.parse(sent.body).results.map((item) => item.providerId), ['uid-263771234567', 'uid-263771234568']);
    const uncertain = await sendSms(request({ recipients: ['263771234569'], message: 'Hi' }));
    assert.equal(JSON.parse(uncertain.body).results[0].status, 'unknown');

    const response = await checkStatus(request({ ids: ['delivered', 'enroute', 'bad-id', 'unknown-status', 'delivered'] }));
    assert.equal(response.statusCode, 200);
    const results = JSON.parse(response.body).results;
    assert.deepEqual(results.map((item) => item.status), ['Delivered', 'Enroute', undefined, undefined]);
    assert.match(results[2].error, /could not be checked/i);
    assert.match(results[3].error, /could not be checked/i);
    assert.ok(peak <= 5);
  } finally {
    global.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.SMSX_BEARER_TOKEN;
    else process.env.SMSX_BEARER_TOKEN = originalToken;
  }
});
