const { timingSafeEqual } = require('node:crypto');
const line = require('../shared/line-notifier');

function hasValidToken(req, expected) {
  // Azure Static Web Apps may replace the Authorization header before the
  // request reaches a managed Functions API. Prefer a dedicated custom header.
  const customHeader = req.headers?.['x-project-planning-token'] || req.headers?.['X-Project-Planning-Token'] || '';
  const authorization = req.headers?.authorization || req.headers?.Authorization || '';
  const match = /^Bearer\s+(.+?)\s*$/i.exec(authorization.trim());
  const supplied = (typeof customHeader === 'string' && customHeader.trim()) || match?.[1]?.trim() || '';
  const configured = typeof expected === 'string' ? expected.trim() : '';
  return configured.length >= 32 &&
    Buffer.byteLength(configured) === Buffer.byteLength(supplied) &&
    timingSafeEqual(Buffer.from(configured), Buffer.from(supplied));
}

module.exports = async function (context, req) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  };
  const expected = process.env.PROJECT_PLANNING_NOTIFICATION_FLOW_TOKEN;
  if (!hasValidToken(req, expected)) {
    const customHeader = req.headers?.['x-project-planning-token'] || req.headers?.['X-Project-Planning-Token'] || '';
    context.log.warn('Project Planning LINE authorization rejected', {
      expectedTokenConfigured: typeof expected === 'string' && expected.trim().length >= 32,
      customTokenHeaderPresent: Boolean(customHeader),
      authorizationHeaderPresent: Boolean(req.headers?.authorization || req.headers?.Authorization)
    });
    context.res = { status: 401, headers, body: { ok: false, error: 'Unauthorized' } };
    return;
  }

  const payload = req.body || {};
  const projectName = typeof payload.projectName === 'string' ? payload.projectName.trim() : '';
  const taskPlanningId = Number(payload.taskPlanningId);
  if (!projectName || projectName.length > 300 || !Number.isSafeInteger(taskPlanningId) || taskPlanningId < 1 || Number(payload.status) !== 210) {
    context.res = { status: 400, headers, body: { ok: false, error: 'Invalid deployment notification payload' } };
    return;
  }
  const accessToken = process.env.PROJECT_PLANNING_LINE_CHANNEL_ACCESS_TOKEN;
  const targetId = process.env.PROJECT_PLANNING_LINE_TARGET_ID;
  if (!accessToken || !targetId) {
    context.res = { status: 503, headers, body: { ok: false, error: 'LINE notification is not configured' } };
    return;
  }

  try {
    const result = await line.sendLinePush(`I'm going to deploy ${projectName}`, { accessToken, targetId });
    if (!result.ok) {
      context.res = { status: 502, headers, body: { ok: false, error: `LINE request failed (HTTP ${result.status})` } };
      return;
    }
    context.res = { status: 200, headers, body: { ok: true, taskPlanningId } };
  } catch (error) {
    context.log.error('Project Planning LINE notification failed:', error.message);
    context.res = { status: 502, headers, body: { ok: false, error: 'LINE notification failed' } };
  }
};
