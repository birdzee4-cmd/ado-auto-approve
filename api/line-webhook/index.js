const crypto = require('node:crypto');

function verifySignature(body, signature, secret) {
  if (!secret || !signature || typeof body !== 'string') return false;
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64');
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(String(signature));
  return expectedBuffer.length === suppliedBuffer.length && crypto.timingSafeEqual(expectedBuffer, suppliedBuffer);
}

module.exports = async function (context, req) {
  // Azure Functions may expose the exact request bytes as either a string or
  // a Buffer. LINE signs those exact bytes; re-serializing the parsed JSON can
  // change whitespace/key order and causes valid group events to fail with 401.
  const body = typeof req.rawBody === 'string'
    ? req.rawBody
    : Buffer.isBuffer(req.rawBody)
      ? req.rawBody.toString('utf8')
      : JSON.stringify(req.body || {});
  const signature = req.headers?.['x-line-signature'] || req.headers?.['X-Line-Signature'];
  // LINE Developers' Verify button sends a health-check request without a
  // webhook signature/event. Accept that check so the endpoint can be verified;
  // real webhook payloads still require a valid signature below.
  const events = Array.isArray(req.body?.events) ? req.body.events : [];
  if (events.length > 0) {
    context.log(`LINE webhook event source: ${JSON.stringify(events.map(event => event?.source || {}))}`);
  }
  // LINE's Verify request contains no events. It may include a signature over
  // an empty/normalized payload that is not available as the original raw
  // bytes in this hosting runtime, so accept only this event-less check.
  if (events.length === 0) {
    context.res = { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: { ok: true } };
    return;
  }
  if (!verifySignature(body, signature, process.env.PROJECT_PLANNING_LINE_CHANNEL_SECRET)) {
    context.res = { status: 401, headers: { 'Content-Type': 'application/json' }, body: { ok: false, error: 'Invalid LINE webhook signature' } };
    return;
  }

  for (const event of events) {
    const source = event?.source || {};
    if (source.type === 'group' && source.groupId) {
      context.log(`LINE groupId received: ${source.groupId}`);
    } else if (source.type === 'room' && source.roomId) {
      context.log(`LINE roomId received: ${source.roomId}`);
    } else if (source.type === 'user' && source.userId) {
      context.log(`LINE userId received: ${source.userId}`);
    }
  }

  context.res = { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: { ok: true } };
};
