const test = require('node:test');
const assert = require('node:assert/strict');

test('modern function entry points preserve HTTP behavior', async () => {
  const [send, status, config, workbook] = await Promise.all([
    import('../netlify/modern-functions/send-sms.mjs'),
    import('../netlify/modern-functions/sms-status.mjs'),
    import('../netlify/modern-functions/supabase-config.mjs'),
    import('../netlify/modern-functions/workbook-sync.mjs'),
  ]);
  const priorToken = process.env.SMSX_BEARER_TOKEN;
  const priorFetch = global.fetch;
  process.env.SMSX_BEARER_TOKEN = 'fake-token';
  global.fetch = async (url) => {
    if (String(url).includes('/auth/v1/user')) return new Response(JSON.stringify({ app_metadata: { role: 'Admin' } }));
    return new Response(JSON.stringify({ data: { uid: 'uid-1', customer_status: 'Delivered' } }));
  };
  try {
    const url = 'https://example.test/.netlify/functions/test';
    const post = (body) => new Request(url, { method: 'POST', headers: { authorization: 'Bearer fake', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    let response = await send.default(post({ recipient: '263771234567', message: 'Hello' }));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).ok, true);
    response = await status.default(post({ ids: ['uid-1'] }));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).results[0].status, 'Delivered');
    response = await config.default(new Request(url));
    assert.equal(response.status, 200);
    assert.ok((await response.json()).url);
    response = await workbook.default(new Request(url, { method: 'POST' }));
    assert.equal(response.status, 401);
    response = await workbook.default(new Request(url));
    assert.equal(response.status, 405);
  } finally {
    global.fetch = priorFetch;
    if (priorToken === undefined) delete process.env.SMSX_BEARER_TOKEN;
    else process.env.SMSX_BEARER_TOKEN = priorToken;
  }
});
