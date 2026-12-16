const { createHash, timingSafeEqual } = require('node:crypto');
const line = require('../shared/line-notifier');

function authorized(req, expected) {
  const custom = req.headers?.['x-project-planning-token'] || '';
  const auth = req.headers?.authorization || '';
  const bearer = /^Bearer\s+(.+?)\s*$/i.exec(auth.trim())?.[1] || '';
  const supplied = (typeof custom === 'string' && custom.trim()) || bearer.trim();
  const token = typeof expected === 'string' ? expected.trim() : '';
  return token.length >= 32 && Buffer.byteLength(token) === Buffer.byteLength(supplied) && timingSafeEqual(Buffer.from(token), Buffer.from(supplied));
}

function safeLineError(body) {
  if (typeof body !== 'string') return {};
  let parsed;
  try { parsed = JSON.parse(body); } catch { return {}; }
  if (!parsed || typeof parsed !== 'object') return {};
  const safeText = (value) => typeof value === 'string'
    ? value.replace(/[\r\n\t]+/g, ' ').slice(0, 400)
    : undefined;
  const details = Array.isArray(parsed.details)
    ? parsed.details.slice(0, 8).map((item) => ({
        property: safeText(item?.property),
        message: safeText(item?.message)
      })).filter((item) => item.property || item.message)
    : [];
  return { message: safeText(parsed.message), details };
}

module.exports = async function (context, req) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  const reply = (status, body) => { context.res = { status, headers, body }; };
  if (!authorized(req, process.env.PROJECT_PLANNING_NOTIFICATION_FLOW_TOKEN)) {
    reply(401, { ok: false, error: 'Unauthorized' });
    return;
  }
  let body = req.body || {};
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const date = typeof body.summaryDate === 'string' ? body.summaryDate : '';
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00.000Z`) : null;
  if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date ||
      !Array.isArray(body.projectNames) || body.projectNames.length > 10000) {
    reply(400, { ok: false, error: 'Invalid summary payload' });
    return;
  }
  const projects = [];
  const seen = new Set();
  for (const raw of body.projectNames) {
    const nameValue = typeof raw === 'string' ? raw : raw && typeof raw === 'object' ? raw.projectName : '';
    if (typeof nameValue !== 'string') continue;
    const name = nameValue.trim();
    const key = name.toLocaleLowerCase('en-US');
    if (!name || name.length > 300 || seen.has(key)) continue;
    seen.add(key);
    const changedAt = raw && typeof raw === 'object' && typeof raw.changedAt === 'string' ? new Date(raw.changedAt) : null;
    const completedAt = changedAt && !Number.isNaN(changedAt.getTime())
      ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(changedAt)
      : '';
    projects.push({ name, completedAt });
  }
  if (!projects.length) {
    reply(200, { ok: true, skipped: true, reason: 'No projects', summaryDate: date, sentParts: 0 });
    return;
  }
  const accessToken = process.env.PROJECT_PLANNING_LINE_CHANNEL_ACCESS_TOKEN;
  const targetId = process.env.PROJECT_PLANNING_LINE_TARGET_ID;
  if (!accessToken || !targetId) {
    reply(503, { ok: false, error: 'LINE notification is not configured' });
    return;
  }
  const header = `Deployment Complete | ${date}`;
  const chunks = [];
  let current = header;
  for (const project of projects) {
    const entry = `\n• ${project.name}${project.completedAt ? ` | ${project.completedAt}` : ''}`;
    if (current.length + entry.length > 4800 && current !== header) {
      chunks.push(current);
      current = `${header} (ต่อ)`;
    }
    if (current.length + entry.length > 4900) {
      reply(400, { ok: false, error: 'A project name exceeds LINE text limits' });
      return;
    }
    current += entry;
  }
  if (current.trim()) chunks.push(current);
  const retrySeed = typeof body.retryKey === 'string' && body.retryKey.trim() ? body.retryKey.trim() : `project-planning-daily-${date}`;
  if (retrySeed.length > 200) { reply(400, { ok: false, error: 'Invalid retry key' }); return; }
  // Include the actual report text in the LINE idempotency key. A date-only key
  // makes LINE treat corrected content (for example, newly added completion
  // times) as a duplicate of an earlier version of the same day's report.
  const rootKey = createHash('sha256').update(`${retrySeed}\n${chunks.join('\n---PART---\n')}`).digest('hex');
  let sentParts = 0;
  let duplicateParts = 0;
  for (let i = 0; i < chunks.length; i++) {
    const digest = createHash('sha256').update(`${rootKey}:${i + 1}`).digest();
    const bytes = Buffer.from(digest.subarray(0, 16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = bytes.toString('hex');
    const retryKey = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    try {
      const result = await line.sendLinePush(chunks[i], { accessToken, targetId, retryKey });
      if (result.status === 409) {
        // LINE confirms that this exact request key was already accepted.
        duplicateParts++;
      } else if (result.ok) {
        sentParts++;
      } else {
        const lineError = safeLineError(result.body);
        const retryable = [408, 425, 429].includes(result.status) || result.status >= 500;
        const responseStatus = result.status >= 400 && result.status < 500 && !retryable
          ? result.status
          : 502;
        context.log.error('Project Planning daily LINE summary batch failed', {
          batch: i + 1,
          status: result.status,
          lineMessage: lineError.message,
          lineDetails: lineError.details
        });
        reply(responseStatus, {
          ok: false,
          summaryDate: date,
          sentParts,
          duplicateParts,
          totalParts: chunks.length,
          failedPart: i + 1,
          error: `LINE request failed (HTTP ${result.status})`,
          ...(lineError.message ? { lineMessage: lineError.message } : {}),
          ...(lineError.details?.length ? { lineDetails: lineError.details } : {})
        });
        return;
      }
    } catch (error) {
      context.log.error('Project Planning daily LINE summary batch failed', { batch: i + 1, message: error.message });
      reply(502, { ok: false, summaryDate: date, sentParts, duplicateParts, totalParts: chunks.length, failedPart: i + 1, error: 'LINE notification failed' });
      return;
    }
  }
  reply(200, { ok: true, summaryDate: date, projectCount: projects.length, sentParts, duplicateParts });
};

