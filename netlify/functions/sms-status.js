const { authorize, respond } = require('./lib/sms-auth');

const SMSX_URL = 'https://portal.smsx.app/api/v3/sms/';
const MAX_IDS = 25;
const MAX_CONCURRENT = 5;
const STATUSES = new Set(['Enroute', 'Delivered', 'Undelivered', 'Expired', 'Skipped', 'Scheduled']);

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return respond(405, { error: 'Use POST to check SMS status.' });
  const auth = await authorize(event);
  if (auth.error) return auth.error;
  let payload;
  try {
    payload = JSON.parse(event.body || '');
  } catch {
    return respond(400, { error: 'Provide a valid JSON request body.' });
  }
  if (!payload || !Array.isArray(payload.ids) || payload.ids.length < 1 || payload.ids.length > MAX_IDS
      || payload.ids.some((id) => typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id))) {
    return respond(400, { error: `Provide between 1 and ${MAX_IDS} valid message IDs.` });
  }
  const ids = [...new Set(payload.ids)];
  const results = new Array(ids.length);
  let next = 0;
  const worker = async () => {
    while (next < ids.length) {
      const index = next++;
      const id = ids[index];
      try {
        const response = await fetch(SMSX_URL + encodeURIComponent(id), {
          headers: { Authorization: `Bearer ${auth.token}`, Accept: 'application/json' },
        });
        if (!response.ok) throw new Error(`SMS provider returned HTTP ${response.status}.`);
        const result = await response.json();
        const status = result?.data?.customer_status;
        if (!STATUSES.has(status)) throw new Error('SMS provider returned an unknown delivery status.');
        results[index] = { id, status };
      } catch (error) {
        console.error('Could not check SMS delivery status.', error);
        results[index] = { id, error: 'Delivery status could not be checked. Try again.' };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT, ids.length) }, worker));
  return respond(200, { results });
};
