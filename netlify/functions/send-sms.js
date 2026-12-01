const { handler: getSupabaseConfig } = require('./supabase-config');
const SMS_TESTER_EMAIL = 'jcmprimaryschoolofficial@gmail.com';

const respond = (statusCode, body) => ({
  statusCode,
  headers: {
    'content-type': 'application/json',
    'cache-control': 'no-store',
  },
  body: JSON.stringify(body),
});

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

  let supabaseConfig;
  try {
    const configResponse = await getSupabaseConfig();
    supabaseConfig = JSON.parse(configResponse.body);
    if (configResponse.statusCode !== 200 || !supabaseConfig.url || !supabaseConfig.anonKey) {
      return respond(503, { error: supabaseConfig.error || 'Supabase authentication is not configured.' });
    }
  } catch (error) {
    console.error('Could not load Supabase configuration for SMS authorization.', error);
    return respond(503, { error: 'Supabase authentication is not configured.' });
  }

  let user;
  try {
    const authResponse = await fetch(new URL('/auth/v1/user', supabaseConfig.url), {
      headers: {
        apikey: supabaseConfig.anonKey,
        authorization: `Bearer ${accessToken}`,
      },
    });
    if (!authResponse.ok) {
      return respond(401, { error: 'Your sign-in session is invalid or expired.' });
    }
    user = await authResponse.json();
    if (!user || typeof user !== 'object') {
      return respond(401, { error: 'Your sign-in session is invalid or expired.' });
    }
  } catch (error) {
    console.error('Could not verify the Supabase session for SMS sending.', error);
    return respond(502, { error: 'Could not verify your sign-in session. Try again.' });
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

  const recipientInput = typeof payload.recipient === 'string' ? payload.recipient.trim() : '';
  const recipient = /^\+?[\d\s().-]+$/.test(recipientInput)
    ? recipientInput.replace(/\D/g, '')
    : '';
  const message = typeof payload.message === 'string' ? payload.message.trim() : '';

  if (!/^[1-9]\d{7,14}$/.test(recipient)) {
    return respond(400, { error: 'Enter a valid international phone number with country code.' });
  }
  if (!message || message.length > 1000) {
    return respond(400, { error: 'Enter a message between 1 and 1000 characters.' });
  }

  let smsResponse;
  try {
    smsResponse = await fetch('https://portal.smsx.app/api/v3/sms/send', {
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
    return respond(502, { error: 'Could not reach the SMS provider. Try again.' });
  }

  if (!smsResponse.ok) {
    console.error(`SMSX rejected the send request with HTTP ${smsResponse.status}.`);
    return respond(502, { error: `The SMS provider rejected the request (HTTP ${smsResponse.status}).` });
  }

  return respond(200, { ok: true });
};
