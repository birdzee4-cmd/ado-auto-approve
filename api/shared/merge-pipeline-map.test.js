const test = require('node:test');
const assert = require('node:assert/strict');
const mapping = require('./merge-pipeline-map');

function buzzPosPilotPr() {
  return {
    title: '#355289 Merge Bug fix into BuzzPosPilot production merge branch',
    repository: { name: 'Net' },
    sourceRefName: 'refs/heads/MergeCode/Dol/Production/buzzpospilot_20260810',
    targetRefName: 'refs/heads/MergeCodeProduction/TH/2026/ModuleandPlugin/BuzzPosPilot/20260807_1035_OP_Service_ModuleAndPlugin_BuzzPosPilot_FromVC12.00_VA28.00_Git_be707f14060bfd151a7efbcc3540_M'
  };
}

test('branch component matching selects BuzzPosPilot instead of a generic Net pipeline', () => {
  const result = mapping.findPossibleStagingPipelineMapping(buzzPosPilotPr());
  assert.equal(result.ciName, 'STG_Service_Module_BuzzPosPilot-CI');
  assert.equal(result.ciId, '7093');
  assert.equal(result.cdId, '6068');
});

test('target branch component selects BuzzPosPilot despite unrelated title tokens', () => {
  const pr = {
    title: '[POS][Backend][API]: Transfer Stock Reason into BuzzPosPilot',
    repository: { name: 'Net' },
    sourceRefName: 'refs/heads/Merge/Earth/feature',
    targetRefName: 'refs/heads/MergeCodeProduction/TH/2026/ModuleandPlugin/BuzzPosPilot'
  };
  assert.equal(mapping.findPossibleStagingPipelineMapping(pr).ciName, 'STG_Service_Module_BuzzPosPilot-CI');
  assert.equal(mapping.findStagingMappingByBranchComponent(pr).ciId, '7093');
});

test('component mapping reports multiple pipelines instead of silently picking one', () => {
  const matches = mapping.findStagingMappingsByBranchComponent({
    repository: { name: 'Net' },
    sourceRefName: 'refs/heads/Merge/feature',
    targetRefName: 'refs/heads/MergeCodeProduction/TH/2026/UserManagement/OP_Service_UserManagement_FromVC1.0'
  });
  assert.equal(matches.length > 1, true);
  assert.equal(mapping.findStagingMappingByBranchComponent({
    repository: { name: 'Net' },
    sourceRefName: 'refs/heads/Merge/feature',
    targetRefName: 'refs/heads/MergeCodeProduction/TH/2026/UserManagement/OP_Service_UserManagement_FromVC1.0'
  }), null);
});

test('generic Net repository name alone does not produce a pipeline candidate', () => {
  const result = mapping.findPossibleStagingPipelineMapping({
    repository: { name: 'Net' },
    sourceRefName: 'refs/heads/main',
    targetRefName: 'refs/heads/production'
  });
  assert.equal(result, null);
});

test('PR 359856 selects the Gaysorn docker CI/CD branch rule', () => {
  const result = mapping.findMergePipelineRule({
    title: '#359856 merge code',
    repository: { name: 'Net_Web_Gaysorn' },
    sourceRefName: 'refs/heads/Task/T-867906-tay-fix-bug',
    targetRefName: 'refs/heads/MergeCodeProduction/20260826_1442_OP_Website_Gaysorn_Docker_FromVC30.00_Git_7a96c5c125105a53125d0182fd4a123051c362f6'
  });

  assert.equal(result.key, 'net-web-gaysorn-docker');
  assert.equal(result.ci.name, 'STG_Net_Web_Gaysorn_docker-CI');
  assert.equal(result.cd.name, 'stg web gaysorn docker CD');
});

test('candidate tokens prioritize the component and exclude generic repository terms', () => {
  const tokens = mapping.buildCandidateTokens(buzzPosPilotPr());
  assert.equal(tokens.includes('buzzpospilot'), true);
  assert.equal(tokens.includes('net'), false);
  assert.equal(tokens.includes('production'), false);
});

test('Sales Portal API candidate outranks generic Portal Web Docker candidate', () => {
  const pr = {
    title: '#380703 Commit code Merge Code PRD',
    repository: { name: 'Net_Product_Sales_Portal_API' },
    sourceRefName: 'refs/heads/Dev/Merge_20261113_1347_OP_API_Portal_Sales_FromVC53.02_Git_75977cb60b6504c1960841da4267617f9a2be7b6',
    targetRefName: 'refs/heads/MergeCodeProduction/20261113_1347_OP_API_Portal_Sales_FromVC53.02_Git_75977cb60b6504c1960841da4267617f9a2be7b6'
  };
  const result = mapping.findPossibleStagingPipelineMapping(pr);
  assert.equal(result.ciName, 'Stg_Sales_Portal_API-CI');
  assert.equal(result.ciId, '5286');
  assert.equal(result.cdName, 'stg api sales portal CD');
  assert.equal(result.cdId, '4578');
});

test('partner country detection supports all configured country codes', () => {
  const countries = {
    TH: 'Thailand',
    VN: 'Vietnam',
    MY: 'Malaysia',
    PH: 'Philippines',
    ID: 'Indonesia'
  };
  for (const [code, name] of Object.entries(countries)) {
    assert.deepEqual(mapping.getPartnerCountry({
      title: 'Merge component_' + code,
      targetRefName: 'refs/heads/MergeCodeProduction_' + code + '/component'
    }), { code, name, source: 'target-branch' });
  }
});

test('MY branch selects the Malaysia User Management pipeline', () => {
  const pr = {
    title: 'Merge UserManagement_SyncUserListDataWorker_MY',
    repository: { name: 'Net_Productization_User_Management_API' },
    sourceRefName: 'refs/heads/Merge/Arm/SyncUserListDataWorker_MY_20260810',
    targetRefName: 'refs/heads/MergeCodeProduction_MY/SyncUserListDataWorker/20260807_1106_OP_UserManagement_SyncUserListDataWorker_MY'
  };
  const result = mapping.findPossibleStagingPipelineMapping(pr);
  assert.equal(result.ciName, 'MY_Stg_AD-UserManagement-SyncUserListData-Worker-CI');
  assert.equal(result.ciId, '5301');
  assert.equal(result.cdId, '4594');
});

test('legacy pipelines without an explicit country are treated as Thailand only', () => {
  assert.deepEqual(mapping.getPipelineCountry({ ciName: 'STG_Service_Module_BuzzPosPilot-CI' }), {
    code: 'TH',
    name: 'Thailand',
    inferred: true
  });
  assert.equal(mapping.getPipelineCountry({ ciName: 'MY_Stg_Worker-CI' }).code, 'MY');
});

test('VN campaign management PR selects the standard CD for candidate and detected CI', () => {
  const pr = {
    title: '#372961 Node_Product_Campaign_Management_Web',
    repository: { name: 'Node_Product_Campaign_Management_Web' },
    sourceRefName: 'refs/heads/Merge/M-VN-887586',
    targetRefName: 'refs/heads/MergeCodeProduction/Overseas/VN/20261014_1755_OP_Product_Campaign_Management_Website_VN_FromVC4.00'
  };
  const expectedCd = 'VN stg web product campaignmanagement docker CD';
  const candidate = mapping.findPossibleStagingPipelineMapping(pr);
  const detected = mapping.findStagingPipelineMappingByCi('VN_STG_Node_Product_Campaign_Management_Web_docker-CI', pr);
  assert.equal(candidate.cdName, expectedCd);
  assert.equal(candidate.cdId, '5206');
  assert.equal(detected.cdName, expectedCd);
  assert.equal(detected.cdId, '5206');
});

test('PR 374825 selects the ID rulebased overseas CD without overseas in the branch', () => {
  const pr = {
    title: 'Remove User Manual Menu - ID',
    repository: { name: 'Node_Product_Rulebased_Web' },
    sourceRefName: 'refs/heads/UserStory/U-894221-Remove-User-Manual-Menu-ID',
    targetRefName: 'refs/heads/MergeCodeProduction/ID/20261022_1134_OP_Website_RuleBaseID_Docker_FromVC1.01_Git_3e50b349389335991987a8872b8f4bfb97b66b06'
  };
  const candidate = mapping.findPossibleStagingPipelineMapping(pr);
  const detected = mapping.findStagingPipelineMappingByCi('ID_STG_Node_Product_Rulebased_Web_docker-CI', pr);
  for (const result of [candidate, detected]) {
    assert.equal(result.ciId, '6918');
    assert.equal(result.cdName, 'Stg web product rulebased docker overseas CD');
    assert.equal(result.cdId, '6508');
  }
});
