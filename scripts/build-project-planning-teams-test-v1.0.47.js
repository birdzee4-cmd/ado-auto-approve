const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const repo = path.resolve(__dirname, '..');
const version = '1.0.47';
const component = 'ProjectPlanningDeploymentNotification';
const displayName = `OperationsHub-${component}v${version}-Teams55160`;
const work = path.join(repo, 'artifacts', 'power-automate', '_work', 'teams55160-v1047');
const out = path.join(repo, 'artifacts', 'power-automate', `${displayName}-Import.zip`);
const flowId = crypto.randomUUID();

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8');
}

function removeExact(p) {
  if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
}

removeExact(work);
fs.mkdirSync(work, { recursive: true });

const flowDir = path.join(work, 'Microsoft.Flow', 'flows');
const assetDir = path.join(flowDir, flowId);
const teamsApiId = '594d160d-2ee5-4065-9103-ace2b5295371';
const teamsConnectionId = 'ca88fa68-e066-4c91-aab6-4c8021ac3295';

const message = '<p>📢 <b>Notification From Deployment Team</b><br><br>'
  + '🚀 <b>Deploy Type :</b> Deploy Code<br>'
  + '📄 <b>Type Action:</b> Deploy completed<br>'
  + '📄 <b>Task ID :</b> 55160<br>'
  + '📝 <b>Project Name :</b> Website Unilever PH<br>'
  + '👤 <b>Submitted by:</b> it-support@buzzebees.com<br>'
  + '⏰ <b>Submitted at:</b> Thursday, December 3, 2026 9:59:31 PM<br><br>'
  + '⚠️ <b>Please perform testing after deploying to production</b> ⚠️<br>'
  + 'Thanks.<br>CM</p>';

const definition = {
  '$schema': 'http://schemas.microsoft.com/workflows/2016-06-01/workflowdefinition.json#',
  contentVersion: `${version}.0`,
  parameters: {
    '$connections': { defaultValue: {}, type: 'Object' },
    '$authentication': { defaultValue: {}, type: 'SecureObject' }
  },
  triggers: {
    Recurrence: {
      type: 'Recurrence',
      recurrence: { frequency: 'Day', interval: 1, timeZone: 'SE Asia Standard Time' }
    }
  },
  actions: {
    Post_Teams_Test_55160: {
      type: 'OpenApiConnection',
      inputs: {
        parameters: {
          poster: 'Flow bot',
          location: 'Group chat',
          'body/recipient': '19:a0a8b701b02c469b94f493d1ed9903b9@thread.v2',
          'body/messageBody': message
        },
        host: {
          apiId: '/providers/Microsoft.PowerApps/apis/shared_teams',
          connectionName: 'shared_teams-1',
          operationId: 'PostMessageToConversation'
        },
        authentication: "@parameters('$authentication')"
      },
      runAfter: {}
    }
  },
  outputs: {}
};

writeJson(path.join(work, 'manifest.json'), {
  schema: '1.0',
  details: {
    displayName,
    description: 'Teams-only controlled test for Task 55160. Sends one fixed notification to the deployment test group. SQL, SharePoint, LINE, and automatic production processing are intentionally excluded.',
    createdTime: '2026-12-04T00:00:00.000Z',
    packageTelemetryId: crypto.randomUUID(),
    creator: 'N/A',
    sourceEnvironment: ''
  },
  resources: {
    [flowId]: {
      type: 'Microsoft.Flow/flows',
      suggestedCreationType: 'New',
      creationType: 'New',
      details: { displayName },
      configurableBy: 'User',
      hierarchy: 'Root',
      dependsOn: [teamsApiId, teamsConnectionId]
    },
    [teamsApiId]: {
      id: '/providers/Microsoft.PowerApps/apis/shared_teams',
      name: 'shared_teams',
      type: 'Microsoft.PowerApps/apis',
      suggestedCreationType: 'Existing',
      details: { displayName: 'Microsoft Teams', iconUri: 'https://static.powerapps.com/resource/ppcr/releases/v1.0.1826/1.0.1826.4868/teams/icon.png' },
      configurableBy: 'System',
      hierarchy: 'Child',
      dependsOn: []
    },
    [teamsConnectionId]: {
      type: 'Microsoft.PowerApps/apis/connections',
      suggestedCreationType: 'Existing',
      creationType: 'Existing',
      details: { displayName: 'it-support@buzzebees.com', iconUri: 'https://static.powerapps.com/resource/ppcr/releases/v1.0.1826/1.0.1826.4868/teams/icon.png' },
      configurableBy: 'User',
      hierarchy: 'Child',
      dependsOn: [teamsApiId]
    }
  }
});

writeJson(path.join(flowDir, 'manifest.json'), { packageSchemaVersion: '1.0', flowAssets: { assetPaths: [flowId] } });
writeJson(path.join(assetDir, 'apisMap.json'), { 'shared_teams-1': teamsApiId });
writeJson(path.join(assetDir, 'connectionsMap.json'), { 'shared_teams-1': teamsConnectionId });
writeJson(path.join(assetDir, 'definition.json'), {
  properties: {
    apiId: '/providers/Microsoft.PowerApps/apis/shared_logicflows',
    displayName,
    definition,
    connectionReferences: {
      'shared_teams-1': {
        connectionName: teamsConnectionId,
        source: 'Embedded',
        id: '/providers/Microsoft.PowerApps/apis/shared_teams',
        tier: 'NotSpecified',
        apiName: 'teams',
        isProcessSimpleApiReferenceConversionAlreadyDone: false
      }
    },
    flowFailureAlertSubscribed: false,
    isManaged: false,
    metadata: null
  }
});

removeExact(out);
execFileSync('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -Path '${work}\\*' -DestinationPath '${out}' -Force`], { stdio: 'inherit' });

const verify = path.join(work, 'verify');
removeExact(verify);
execFileSync(
  'powershell.exe',
  ['-NoProfile', '-Command', `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${out}', '${verify}')`],
  { stdio: 'inherit' }
);
const rootManifest = JSON.parse(fs.readFileSync(path.join(verify, 'manifest.json'), 'utf8'));
if (rootManifest.details.displayName !== displayName) throw new Error('Manifest display name mismatch');
const extractedDefinition = JSON.parse(fs.readFileSync(path.join(verify, 'Microsoft.Flow', 'flows', flowId, 'definition.json'), 'utf8'));
if (extractedDefinition.properties.displayName !== displayName) throw new Error('Flow display name mismatch');
if (extractedDefinition.properties.definition.contentVersion !== `${version}.0`) throw new Error('Content version mismatch');
if (!JSON.stringify(extractedDefinition).includes('PostMessageToConversation')) throw new Error('Teams action missing');

console.log(JSON.stringify({ out, flowId, displayName, contentVersion: `${version}.0`, teamsOnly: true }, null, 2));
removeExact(verify);
removeExact(work);
