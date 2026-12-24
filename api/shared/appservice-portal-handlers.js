const crypto = require('crypto');

function jsonResponse(context, status, payload, extraHeaders) {
  context.res = {
    status,
    headers: Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    }, extraHeaders || {}),
    body: JSON.stringify(payload)
  };
}

function requirePortalRole(context, req) {
  const auth = require('./auth');
  const requiredRole = process.env.APP_SERVICE_PORTAL_ROLE || 'tester_appservice_manager';
  return auth.requireAnyRole(context, req, [requiredRole, 'admin']);
}

function requireRestartRole(context, req) {
  const automation = trustedOperationsAutomation(req);
  if (automation) return automation;
  const auth = require('./auth');
  const configured = String(process.env.APP_SERVICE_RESTART_ROLES || '').split(',')
    .map(role => role.trim()).filter(Boolean);
  const roles = configured.length ? configured : [process.env.APP_SERVICE_PORTAL_ROLE || 'tester_appservice_manager'];
  if (!roles.includes('admin')) roles.push('admin');
  return auth.requireAnyRole(context, req, roles);
}

function trustedOperationsAutomation(req) {
  const headers = req && req.headers || {};
  const source = String(headers['x-appservice-source'] || '').trim();
  const supplied = String(headers['x-appservice-portal-proxy-secret'] || '');
  const expected = String(process.env.APP_SERVICE_PROXY_SECRET || '');
  if (!['Operations Hub', 'Operations Hub Auto-Restart'].includes(source) || !supplied || !expected || supplied.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) return null;
  const email = String(process.env.OPERATIONS_AUTO_RESTART_ACTOR_EMAIL || '').trim();
  return {
    ok: true,
    principal: { userDetails: email || 'Operations Hub Automation', userRoles: ['admin'] },
    userRoles: ['admin'],
    requiredRoles: ['admin'],
    automation: true
  };
}

async function handleList(context, req) {
  const roleCheck = requirePortalRole(context, req);
  if (!roleCheck.ok) {
    jsonResponse(context, roleCheck.status, roleCheck.body);
    return;
  }

  try {
    const client = require('./appservice-client');
    const forceRefresh = String(req.query && req.query.refresh || '').toLowerCase() === 'true';
    const country = String(req.query && req.query.country || '').trim().toUpperCase();
    const environment = String(req.query && req.query.environment || '').trim().toUpperCase();
    const apps = await client.listAllowedAppServices(forceRefresh, country, environment);
    jsonResponse(context, 200, {
      ok: true,
      apps,
      count: apps.length,
      scope: client.getScope(),
      fetchedAt: new Date().toISOString()
    });
  } catch (err) {
    context.log.error('App Service list failed:', getSafeDiagnostics(err));
    const detail = getPublicErrorDetail(err);
    jsonResponse(context, err.statusCode || 500, {
      ok: false,
      error: 'Failed to list App Services',
      detail,
      scopeHint: 'Managed Identity must have Reader on the configured App Service resource group.',
      diagnostics: getSafeDiagnostics(err)
    });
  }
}

async function handleSettings(context, req) {
  const roleCheck = requirePortalRole(context, req);
  if (!roleCheck.ok) {
    jsonResponse(context, roleCheck.status, roleCheck.body);
    return;
  }

  const roles = roleCheck.userRoles || [];
  const name = String(req.query && req.query.name || '').trim();

  try {
    const client = require('./appservice-client');
    const country = String(req.query && req.query.country || '').trim().toUpperCase();
    const environment = String(req.query && req.query.environment || '').trim().toUpperCase();
    const resourceGroup = String(req.query && req.query.resourceGroup || '').trim();
    const result = await client.getAppSettings(name, country, environment, resourceGroup);
    const maskedSettings = maskSettingsForRoles(result.settings, roles);

    jsonResponse(context, 200, {
      ok: true,
      name: result.app.name,
      resourceGroup: result.app.resourceGroup,
      settings: maskedSettings,
      settingKeys: result.settingKeys,
      fetchedAt: new Date().toISOString()
    });
  } catch (err) {
    const detail = getPublicErrorDetail(err);
    context.log.warn('App settings read failed:', getSafeDiagnostics(err));
    jsonResponse(context, err.statusCode || 500, {
      ok: false,
      error: 'Failed to read App Service settings',
      detail
    });
  }
}

async function handleRestart(context, req) {
  const roleCheck = requireRestartRole(context, req);
  if (!roleCheck.ok) {
    jsonResponse(context, roleCheck.status, roleCheck.body);
    return;
  }

  const auth = require('./auth');
  const user = auth.getUserEmail(roleCheck.principal);
  const roles = roleCheck.userRoles || [];
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = {}; }
  }
  const name = String(body && body.name || '').trim();
  const resourceGroup = String(body && body.resourceGroup || '').trim();
  const country = String(body && body.country || '').trim().toUpperCase();
  const environment = String(body && body.environment || '').trim().toUpperCase();
  const source = String(req.headers && req.headers['x-appservice-source'] || 'App Service Portal');
  const sourcePage = String(req.headers && req.headers['x-appservice-source-page'] || '/portal.html');

  try {
    const client = require('./appservice-client');
    const audit = require('./appservice-audit-client');
    const scope = client.getScope();
    if (source === 'App Service Portal' && body && body.subscriptionId &&
        body.subscriptionId !== scope.subscriptionId) {
      throw Object.assign(new Error('App Service Portal is limited to STG App Services'), { statusCode: 403, expose: true });
    }
    const result = await client.restartAppService(name, user, resourceGroup, body && body.subscriptionId, country, environment);
    const auditResult = await audit.safeAudit(context, {
      action: 'RestartAppService',
      user,
      roles,
      appServiceName: result.app.name,
      resourceGroup: result.app.resourceGroup,
      result: 'Success',
      reason: body && body.reason || (source === 'Operations Hub Auto-Restart' ? 'Automatic P1 App Service restart request submitted' : 'Restart request submitted'),
      logSource: source,
      sourcePage,
      environment: result.environment,
      subscriptionId: result.subscriptionId,
      country: result.country,
      environment: result.environment,
      incidentId: body && body.incidentId,
      workItemId: body && body.workItemId,
      eventKey: 'restart:' + result.app.name + ':' + Date.now()
    });

    jsonResponse(context, 200, {
      ok: true,
      message: 'Restart request submitted successfully',
      name: result.app.name,
      resourceGroup: result.app.resourceGroup,
      cooldownSeconds: result.cooldownSeconds,
      auditLogged: !!(auditResult && auditResult.ok),
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    const client = require('./appservice-client');
    const audit = require('./appservice-audit-client');
    const detail = getPublicErrorDetail(err);
    await audit.safeAudit(context, {
      action: 'RestartAppService',
      user,
      roles,
      appServiceName: name,
      resourceGroup: client.getScope().resourceGroup,
      result: 'Failed',
      reason: detail,
      logSource: source,
      sourcePage,
      environment: client.resolveEnvironment((body && body.subscriptionId) || client.getScope().subscriptionId),
      subscriptionId: (body && body.subscriptionId) || client.getScope().subscriptionId,
      incidentId: body && body.incidentId,
      workItemId: body && body.workItemId,
      eventKey: 'restart-failed:' + (name || 'unknown') + ':' + Date.now()
    });
    context.log.warn('App Service restart failed:', getSafeDiagnostics(err));
    const headers = err.retryAfterSeconds ? { 'Retry-After': String(err.retryAfterSeconds) } : {};
    jsonResponse(context, err.statusCode || 500, {
      ok: false,
      error: 'Failed to restart App Service',
      detail,
      retryAfterSeconds: err.retryAfterSeconds || 0
    }, headers);
  }
}

async function handleLogs(context, req) {
  const roleCheck = requirePortalRole(context, req);
  if (!roleCheck.ok) {
    jsonResponse(context, roleCheck.status, roleCheck.body);
    return;
  }

  try {
    const audit = require('./appservice-audit-client');
    const query = req.query || {};
    const top = Math.max(1, Math.min(parseInt(query.top, 10) || 100, 200));
    const action = normalizeFilter(query.action);
    const resultFilter = normalizeFilter(query.result);
    const environment = normalizeFilter(query.environment);
    const source = normalizeFilter(query.source);
    const app = normalizeFilter(query.app);
    const incident = normalizeFilter(query.incident);
    const workItem = normalizeFilter(query.workItem);
    const user = normalizeFilter(query.user);
    const q = normalizeFilter(query.q);

    const filtered = !!(action || resultFilter || environment || source || app || incident || workItem || user || q);
    const response = await audit.getRecentAuditItems(top, filtered ? 1000 : top);
    if (!response.ok) {
      jsonResponse(context, 502, {
        ok: false,
        error: 'Failed to read App Service Portal Log',
        detail: 'SharePoint returned HTTP ' + response.status
      });
      return;
    }

    const portalItems = (response.body.value || [])
      .map(normalizeAppServiceLogItem)
      .filter(item => String(item.action || '').toLowerCase().includes('restart'));
    // Operations Hub stores auto-restart lifecycle events in its own audit
    // list. Read final events there so the portal log reflects the same source
    // of truth as the incident timeline, without showing the STARTED marker.
    let operationsItems = [];
    let operationsHasMore = false;
    try {
      const operationsSharePoint = require('./operations-sharepoint-client');
      const requestedScan = filtered ? 1000 : top;
      const audits = await operationsSharePoint.listRecentAutoRestartAudit(requestedScan + 1);
      operationsHasMore = audits.length > requestedScan;
      operationsItems = audits
        .filter(event => String(event.eventType || '').toUpperCase() === 'TIER1_AUTO_RESTART_APP_SERVICE')
        .filter(event => ['SUCCEEDED', 'FAILED'].includes(String(event.result || '').toUpperCase()))
        .map(normalizeOperationsAutoRestartItem);
    } catch (error) {
      context.log.warn('Operations Hub auto-restart audit unavailable:', getSafeDiagnostics(error));
    }
    const deduped = new Map();
    for (const item of [...portalItems, ...operationsItems]) {
      const key = item.eventKey || `${item.source}|${item.incidentId}|${item.workItemId}|${item.appServiceName}|${item.action}|${item.result}|${item.createdAt}`;
      if (!deduped.has(key)) deduped.set(key, item);
    }
    const allItems = [...deduped.values()];
    const items = allItems
      .filter(item => {
        if (action && !String(item.action || '').toLowerCase().includes(action)) return false;
        if (resultFilter && !String(item.result || '').toLowerCase().includes(resultFilter)) return false;
        if (environment && String(item.environment || '').toLowerCase() !== environment) return false;
        if (source && !String(item.source || '').toLowerCase().includes(source)) return false;
        if (app && !String(item.appServiceName || '').toLowerCase().includes(app)) return false;
        if (incident && String(item.incidentId || '').toLowerCase() !== incident) return false;
        if (workItem && String(item.workItemId || '').toLowerCase() !== workItem) return false;
        if (user && !String(item.user || '').toLowerCase().includes(user)) return false;
        if (q && !matchesAppServiceLogKeyword(item, q)) return false;
        return true;
      })
      .sort(sortLogNewestFirst)
      .slice(0, top);

    jsonResponse(context, 200, {
      ok: true,
      count: items.length,
      totalFetched: allItems.length,
      hasMore: !!response.body.hasMore || operationsHasMore || items.length < allItems.length,
      top,
      fetchedAt: new Date().toISOString(),
      stats: buildAppServiceLogStats(items),
      items
    });
  } catch (err) {
    context.log.error('App Service portal log read failed:', getSafeDiagnostics(err));
    jsonResponse(context, err.statusCode || 500, {
      ok: false,
      error: 'Failed to read App Service Portal Log',
      detail: getAppServiceLogErrorDetail(err),
      diagnostics: getSafeDiagnostics(err)
    });
  }
}

function normalizeOperationsAutoRestartItem(event) {
  const result = String(event.result || '').toUpperCase();
  const detail = String(event.detail || '');
  const resourceMatch = detail.match(/(?:completed for|failed for|resource)\s+([^;:]+)/i);
  const appServiceName = (resourceMatch && resourceMatch[1] || '').trim();
  const user = String(event.operationsUserEmail || '').trim() || 'Operations Hub Automation';
  const createdAt = event.timestamp || '';
  const environment = /^prd-/i.test(appServiceName) ? 'prd' : /^stg-/i.test(appServiceName) ? 'stg' : 'unknown';
  return {
    id: `operations-hub-${event.eventId || event.eventKey || createdAt}`,
    createdAt,
    lastModifiedAt: createdAt,
    title: `Tier1 auto restart app service - ${appServiceName || event.incidentId || 'unknown resource'}`,
    action: 'RestartAppService',
    user,
    userRoles: 'Operations Hub Automation',
    appServiceName,
    resourceGroup: '',
    result: result === 'SUCCEEDED' ? 'Success' : 'Failed',
    reason: detail,
    source: 'Operations Hub',
    environment,
    environmentInferred: environment !== 'unknown',
    subscriptionId: '',
    sourcePage: 'Incident Command Center',
    incidentId: event.incidentId || '',
    workItemId: event.workItemId == null ? '' : String(event.workItemId),
    eventKey: event.eventKey || event.eventId || '',
    viewedSettingKeys: ''
  };
}

function getPublicErrorDetail(err) {
  if (err && err.expose) return err.message;
  const code = String(err && err.code || '');
  const status = Number(err && err.statusCode);
  if (code === 'AuthorizationFailed' || status === 403) {
    return 'Azure denied this request. Check the backend Azure identity permissions on the target App Service (Microsoft.Web/sites/read and Microsoft.Web/sites/restart/action).';
  }
  if (['ResourceNotFound', 'ResourceGroupNotFound', 'SubscriptionNotFound'].includes(code) || status === 404) {
    return 'App Service was not found in the selected Azure subscription and resource group. Check the incident resource name, resource group, and backend subscription configuration.';
  }
  if (status === 401 || ['AuthenticationFailed', 'InvalidAuthenticationToken'].includes(code)) {
    return 'Azure authentication failed. Check the backend Azure credential for the selected subscription.';
  }
  return 'Azure App Service request failed. Check Managed Identity, RBAC, and environment variables.';
}

function maskSettingsForRoles(settings, roles) {
  const rows = Array.isArray(settings) ? settings : [];
  if (hasUnrestrictedAdminRole(roles)) return rows;

  return rows.map(item => {
    if (!isAdminOnlySetting(item && item.name)) return item;
    return Object.assign({}, item, {
      value: '[Hidden: admin only]',
      masked: true
    });
  });
}

function hasUnrestrictedAdminRole(roles) {
  const normalizedRoles = (Array.isArray(roles) ? roles : [])
    .map(role => String(role || '').trim().toLowerCase());
  return normalizedRoles.includes('admin');
}

function isAdminOnlySetting(name) {
  const normalizedName = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/_+/g, '');
  return normalizedName === 'backofficeurlsettingsstatmiscpassword' ||
    normalizedName === 'keyvaultclientsecret' ||
    normalizedName === 'dockerregistryserverpassword';
}

function getAppServiceLogErrorDetail(err) {
  const message = String(err && err.message || '').trim();
  if (!message) return 'Unable to read App Service Portal Log';
  return message
    .replace(/client_secret=[^&\s]+/gi, 'client_secret=REDACTED')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer REDACTED');
}

function getSafeDiagnostics(err) {
  return {
    statusCode: err && err.statusCode,
    code: err && err.code,
    name: err && err.name,
    hasIdentityEndpoint: !!process.env.IDENTITY_ENDPOINT,
    hasIdentityHeader: !!process.env.IDENTITY_HEADER,
    hasMsiEndpoint: !!process.env.MSI_ENDPOINT,
    hasMsiSecret: !!process.env.MSI_SECRET,
    hasAzureTenantId: !!process.env.AZURE_TENANT_ID,
    hasAppServiceSubscriptionId: !!process.env.APP_SERVICE_SUBSCRIPTION_ID,
    hasAppServiceResourceGroup: !!process.env.APP_SERVICE_RESOURCE_GROUP
  };
}

function normalizeAppServiceLogItem(item) {
  const fields = item && item.fields || {};
  const source = fields.Log_Source || 'App Service Portal';
  const recordedEnvironment = String(fields.Environment || '').trim().toUpperCase();
  const inferredEnvironment = ['Incident Command Center', 'Operations Hub'].includes(source) &&
    (!recordedEnvironment || recordedEnvironment === 'UNKNOWN')
    ? (/^prd-/i.test(fields.App_Service_Name || '') ? 'PRD' :
      /^stg-/i.test(fields.App_Service_Name || '') ? 'STG' : '') : '';
  return {
    id: item.id,
    createdAt: item.createdDateTime,
    lastModifiedAt: item.lastModifiedDateTime,
    title: fields.Title || '',
    action: fields.Action || '',
    user: fields.User || '',
    userRoles: fields.User_Roles || '',
    appServiceName: fields.App_Service_Name || '',
    resourceGroup: fields.Resource_Group || '',
    result: fields.Result || '',
    reason: fields.Reason || '',
    source,
    // Before Environment was introduced, Portal could only target STG.
    // Preserve that historical meaning instead of showing legacy rows as unknown.
    environment: (inferredEnvironment || recordedEnvironment || (source === 'App Service Portal' ? 'STG' : 'UNKNOWN')).toLowerCase(),
    environmentInferred: !!inferredEnvironment,
    subscriptionId: fields.Subscription_ID || '',
    sourcePage: fields.Source_Page || '',
    incidentId: fields.Incident_ID || '',
    workItemId: fields.Work_Item_ID || '',
    eventKey: fields.Event_Key || '',
    viewedSettingKeys: fields.Viewed_Setting_Keys || ''
  };
}

function sortLogNewestFirst(a, b) {
  const timeB = Date.parse(b && b.createdAt);
  const timeA = Date.parse(a && a.createdAt);
  if (Number.isFinite(timeB) && Number.isFinite(timeA) && timeB !== timeA) return timeB - timeA;
  return (parseInt(b && b.id, 10) || 0) - (parseInt(a && a.id, 10) || 0);
}

function buildAppServiceLogStats(items) {
  const rows = Array.isArray(items) ? items : [];
  return {
    total: rows.length,
    restarts: rows.filter(item => String(item.action || '').toLowerCase().includes('restart')).length,
    success: rows.filter(item => String(item.result || '').toLowerCase() === 'success').length,
    failed: rows.filter(item => {
      const text = [item.result, item.reason, item.action].join(' ').toLowerCase();
      return text.includes('fail') || text.includes('error');
    }).length
  };
}

function normalizeFilter(value) {
  const text = String(value || '').trim().toLowerCase();
  return text === 'all' ? '' : text;
}

function matchesAppServiceLogKeyword(item, keyword) {
  const haystack = [
    item.title,
    item.action,
    item.user,
    item.userRoles,
    item.appServiceName,
    item.resourceGroup,
    item.result,
    item.reason,
    item.source,
    item.environment,
    item.sourcePage,
    item.incidentId,
    item.workItemId,
    item.eventKey,
    item.viewedSettingKeys
  ].join(' ').toLowerCase();
  return haystack.includes(keyword);
}

module.exports = {
  jsonResponse,
  requirePortalRole,
  requireRestartRole,
  trustedOperationsAutomation,
  handleList,
  handleSettings,
  handleRestart,
  handleLogs,
  getPublicErrorDetail,
  getAppServiceLogErrorDetail,
  getSafeDiagnostics
};
