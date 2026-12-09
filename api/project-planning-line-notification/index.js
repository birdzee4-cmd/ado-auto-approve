const { timingSafeEqual } = require('node:crypto');
const line = require('../shared/line-notifier');

function hasValidToken(req, expected) {
  const authorization = req.headers?.authorization || req.headers?.Authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  const supplied = match?.[1] || '';
  return typeof expected === 'string' && expected.length >= 32 &&
    Buffer.byteLength(expected) === Buffer.byteLength(supplied) &&
    timingSafeEqual(Buffer.from(expected), Buffer.from(supplied));
}

module.exports = async function (context, req) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  };
  const expected = process.env.PROJECT_PLANNING_NOTIFICATION_FLOW_TOKEN;
  if (!hasValidToken(req, expected)) {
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
