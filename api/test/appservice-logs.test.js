const assert = require('node:assert/strict');
const test = require('node:test');
const handlers = require('../shared/appservice-portal-handlers');
const audit = require('../shared/appservice-audit-client');
const operationsSharePoint = require('../shared/operations-sharepoint-client');

function principal(roles) {
  return Buffer.from(JSON.stringify({ userId: 'operator', userRoles: roles })).toString('base64');
}

test('Portal log search scans older rows and matches Incident and Work Item IDs exactly', async () => {
  const original = audit.getRecentAuditItems;
  const originalOperations = operationsSharePoint.listRecentAutoRestartAudit;
  operationsSharePoint.listRecentAutoRestartAudit = async () => [];
  const calls = [];
  audit.getRecentAuditItems = async (top, scanLimit) => {
    calls.push({ top, scanLimit });
    return {
      ok: true,
      body: {
        value: [
          { id: '1', fields: { Action: 'RestartAppService', Incident_ID: 'INC-10', Work_Item_ID: '42', Environment: 'PRD' } },
          { id: '2', fields: { Action: 'RestartAppService', Incident_ID: 'INC-100', Work_Item_ID: '420', Environment: 'PRD' } },
          { id: '3', fields: { Action: 'ViewSettings', Incident_ID: 'INC-10', Work_Item_ID: '42' } }
        ],
        hasMore: true
      }
    };
  };

  try {
    const context = { log: { error() {} } };
    await handlers.handleLogs(context, {
      headers: { 'x-ms-client-principal': principal(['tester_appservice_manager']) },
      query: { incident: 'inc-10', workItem: '42', top: '50' }
    });
    const body = JSON.parse(context.res.body);
    assert.equal(context.res.status, 200);
    assert.deepEqual(calls, [{ top: 50, scanLimit: 1000 }]);
    assert.equal(body.count, 1);
    assert.equal(body.items[0].incidentId, 'INC-10');
    assert.equal(body.items[0].workItemId, '42');
    assert.equal(body.hasMore, true);
  } finally {
    audit.getRecentAuditItems = original;
    operationsSharePoint.listRecentAutoRestartAudit = originalOperations;
  }
});

test('Portal displays inferred PRD only when an older Hub row has no environment', async () => {
  const original = audit.getRecentAuditItems;
  const originalOperations = operationsSharePoint.listRecentAutoRestartAudit;
  operationsSharePoint.listRecentAutoRestartAudit = async () => [];
  audit.getRecentAuditItems = async () => ({ ok: true, body: { value: [
    { id: '1', fields: { Action: 'RestartAppService', Log_Source: 'Incident Command Center',
      App_Service_Name: 'prd-checkout', Environment: 'UNKNOWN' } },
    { id: '2', fields: { Action: 'RestartAppService', Log_Source: 'App Service Portal',
      App_Service_Name: 'prd-test', Environment: 'STG' } }
  ] } });
  try {
    const context = { log: { error() {} } };
    await handlers.handleLogs(context, {
      headers: { 'x-ms-client-principal': principal(['tester_appservice_manager']) }, query: {}
    });
    const items = JSON.parse(context.res.body).items;
    assert.equal(items[0].environment, 'stg');
    assert.equal(items[0].environmentInferred, false);
    assert.equal(items[1].environment, 'prd');
    assert.equal(items[1].environmentInferred, true);
  } finally {
    audit.getRecentAuditItems = original;
    operationsSharePoint.listRecentAutoRestartAudit = originalOperations;
  }
});

test('Portal Logs includes final Operations Hub auto-restart audit records', async () => {
  const originalPortal = audit.getRecentAuditItems;
  const originalOperations = operationsSharePoint.listRecentAutoRestartAudit;
  audit.getRecentAuditItems = async () => ({ ok: true, body: { value: [] } });
  operationsSharePoint.listRecentAutoRestartAudit = async limit => {
    assert.equal(limit, 101);
    return [
      { eventId: 'start', eventType: 'TIER1_AUTO_RESTART_APP_SERVICE', result: 'STARTED', detail: 'resource prd-ignored', timestamp: '2026-12-24T13:15:06Z' },
      { eventId: 'done', eventKey: 'operations-auto-restart:INC-1:completed', eventType: 'TIER1_AUTO_RESTART_APP_SERVICE', result: 'SUCCEEDED', detail: 'Automatic Restart App Service completed for prd-web-singha-docker; VSTS Discussion added.', timestamp: '2026-12-24T13:15:08Z', incidentId: 'INC-1', workItemId: 928707 }
    ];
  };
  try {
    const context = { log: { error() {}, warn() {} } };
    await handlers.handleLogs(context, {
      headers: { 'x-ms-client-principal': principal(['tester_appservice_manager']) }, query: {}
    });
    const body = JSON.parse(context.res.body);
    assert.equal(context.res.status, 200);
    assert.equal(body.count, 1);
    assert.equal(body.items[0].source, 'Operations Hub');
    assert.equal(body.items[0].appServiceName, 'prd-web-singha-docker');
    assert.equal(body.items[0].result, 'Success');
    assert.equal(body.items[0].incidentId, 'INC-1');
    assert.equal(body.items[0].workItemId, '928707');
  } finally {
    audit.getRecentAuditItems = originalPortal;
    operationsSharePoint.listRecentAutoRestartAudit = originalOperations;
  }
});
test('Operations Hub automation is accepted only with the proxy secret', () => {
  const previous = process.env.APP_SERVICE_PROXY_SECRET;
  process.env.APP_SERVICE_PROXY_SECRET = 'proxy-secret';
  try {
    const accepted = handlers.trustedOperationsAutomation({ headers: {
      'x-appservice-source': 'Operations Hub',
      'x-appservice-portal-proxy-secret': 'proxy-secret'
    } });
    assert.equal(accepted.ok, true);
    assert.equal(accepted.automation, true);
    assert.deepEqual(accepted.userRoles, ['admin']);

    assert.equal(handlers.trustedOperationsAutomation({ headers: {
      'x-appservice-source': 'Operations Hub',
      'x-appservice-portal-proxy-secret': 'wrong-secret'
    } }), null);
    assert.equal(handlers.trustedOperationsAutomation({ headers: {
      'x-appservice-source': 'App Service Portal',
      'x-appservice-portal-proxy-secret': 'proxy-secret'
    } }), null);
  } finally {
    if (previous == null) delete process.env.APP_SERVICE_PROXY_SECRET;
    else process.env.APP_SERVICE_PROXY_SECRET = previous;
  }
});
