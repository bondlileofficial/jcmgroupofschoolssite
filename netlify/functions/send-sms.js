const { handler: getSupabaseConfig } = require('./supabase-config');

const SMS_TESTER_EMAIL = 'jcmprimaryschoolofficial@gmail.com';
const SMSX_URL = 'https://portal.smsx.app/api/v3/sms/send';
const MAX_RECIPIENTS = 100;
const MAX_CONCURRENT_SENDS = 5;

const respond = (statusCode, body) => ({
  statusCode,
  headers: {
    'content-type': 'application/json',
    'cache-control': 'no-store',
  },
  body: JSON.stringify(body),
});

const getSupabaseUser = async (accessToken) => {
  const configResponse = await getSupabaseConfig();
  const config = JSON.parse(configResponse.body);
  if (configResponse.statusCode !== 200 || !config.url || !config.anonKey) {
    throw new Error(config.error || 'Supabase authentication is not configured.');
  }

  const response = await fetch(new URL('/auth/v1/user', config.url), {
    headers: {
      apikey: config.anonKey,
      authorization: `Bearer ${accessToken}`,
    },
  });
  if (!response.ok) return null;

  const user = await response.json();
  return user && typeof user === 'object' ? user : null;
};

const sendOne = async (recipient, message, token) => {
  let response;
  try {
    response = await fetch(SMSX_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        recipient,
        sender_id: 'JCM Schools',
        type: 'plain',
        message,
      }),
    });
  } catch (error) {
    console.error('Could not reach the SMSX service.', error);
    return { recipient, status: 'failed', error: 'Could not reach the SMS provider.' };
  }

  const responseText = await response.text();
  let responseBody = {};
  if (responseText) {
    try {
      responseBody = JSON.parse(responseText);
    } catch (error) {
      console.error('SMSX returned a non-JSON response.', error);
    }
  }

  if (!response.ok) {
    console.error(`SMSX rejected a send request with HTTP ${response.status}.`);
    return {
      recipient,
      status: 'failed',
      error: typeof responseBody.message === 'string'
        ? responseBody.message.slice(0, 200)
        : `SMSX returned HTTP ${response.status}.`,
    };
  }

  return {
    recipient,
    status: 'accepted',
    providerId: responseBody.data?.uid || null,
  };
};

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return respond(405, { error: 'Use POST to send an SMS.' });
  }

  const token = process.env.SMSX_BEARER_TOKEN?.trim();
  if (!token) {
    return respond(503, { error: 'SMS sending is not configured. Set SMSX_BEARER_TOKEN in Netlify.' });
  }

  const authorization = event.headers?.authorization || event.headers?.Authorization || '';
  const accessToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!accessToken) {
    return respond(401, { error: 'Sign in with an administrator account to send an SMS.' });
  }

  let user;
  try {
    user = await getSupabaseUser(accessToken);
  } catch (error) {
    console.error('Could not verify the Supabase session for SMS sending.', error);
    return respond(503, { error: 'Could not verify your sign-in session. Try again.' });
  }
  if (!user) {
    return respond(401, { error: 'Your sign-in session is invalid or expired.' });
  }

  const isAdmin = user.app_metadata?.role === 'Admin';
  const isSmsTester = typeof user.email === 'string'
    && user.email.trim().toLowerCase() === SMS_TESTER_EMAIL;
  if (!isAdmin && !isSmsTester) {
    return respond(403, { error: 'Only administrators or the approved SMS tester can send messages.' });
  }

  let payload;
  try {
    payload = JSON.parse(event.body || '');
  } catch {
    return respond(400, { error: 'Provide a valid JSON request body.' });
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return respond(400, { error: 'Provide a valid JSON request body.' });
  }

  const isBatch = Array.isArray(payload.recipients);
  const recipientInputs = isBatch ? payload.recipients : [payload.recipient];
  if (recipientInputs.length < 1 || recipientInputs.length > MAX_RECIPIENTS) {
    return respond(400, { error: `Send to between 1 and ${MAX_RECIPIENTS} recipients at a time.` });
  }

  const recipients = [...new Set(recipientInputs.map((input) => {
    const value = typeof input === 'string' ? input.trim() : '';
    return /^\+?[\d\s().-]+$/.test(value) ? value.replace(/\D/g, '') : '';
  }))];
  if (recipients.length < 1 || recipients.some((recipient) => !/^[1-9]\d{7,14}$/.test(recipient))) {
    return respond(400, { error: 'Enter valid international phone numbers with country codes.' });
  }

  const message = typeof payload.message === 'string' ? payload.message.trim() : '';
  if (!message || message.length > 1000) {
    return respond(400, { error: 'Enter a message between 1 and 1000 characters.' });
  }

  const results = new Array(recipients.length);
  let nextIndex = 0;
  const worker = async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= recipients.length) return;
      results[index] = await sendOne(recipients[index], message, token);
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT_SENDS, recipients.length) }, worker));

  if (!isBatch) {
    if (results[0].status !== 'accepted') return respond(502, { error: results[0].error });
    return respond(200, { ok: true });
  }

  const acceptedCount = results.filter((result) => result.status === 'accepted').length;
  return respond(200, {
    ok: acceptedCount === results.length,
    total: results.length,
    acceptedCount,
    failedCount: results.length - acceptedCount,
    results,
  });
};
