const test = require('node:test');
const assert = require('node:assert/strict');
const lookup = require('./index');
const ado = require('../shared/ado-client');
const auth = require('../shared/auth');
const delegated = require('../shared/ado-user-token');

const helpers = lookup._test;

test('Merge Lookup maps a component branch to BuzzPosPilot with or without a current build', async () => {
  const originals = {
    parseClientPrincipal: auth.parseClientPrincipal,
    getValidAccessToken: delegated.getValidAccessToken,
    getPullRequest: ado.getPullRequest,
    getBuildsForBranch: ado.getBuildsForBranch,
    getPullRequestStatuses: ado.getPullRequestStatuses,
    listBuilds: ado.listBuilds
  };
  const buildQueries = [];
  let includeCurrentBuild = false;
  const pr = {
    pullRequestId: 123456,
    title: '[POS][Backend][API]: Transfer Stock Reason into BuzzPosPilot',
    repository: { id: 'repo-id', name: 'Net', webUrl: 'https://dev.azure.com/example/Net/_git/Net' },
    sourceRefName: 'refs/heads/Merge/Earth/feature',
    targetRefName: 'refs/heads/MergeCodeProduction/TH/2026/ModuleandPlugin/BuzzPosPilot',
    status: 'completed',
    creationDate: '2026-12-16T07:15:00Z',
    closedDate: '2026-12-16T08:15:00Z'
  };
  auth.parseClientPrincipal = () => ({ userId: 'test-user' });
  delegated.getValidAccessToken = async () => ({ ok: true, accessToken: 'test-token' });
  ado.getPullRequest = async () => ({ ok: true, body: pr });
  ado.getBuildsForBranch = async () => ({ ok: true, body: { value: [] } });
  ado.getPullRequestStatuses = async () => ({ ok: true, body: { value: [] } });
  ado.listBuilds = async options => {
    buildQueries.push(options);
    if (includeCurrentBuild && options.branchName === pr.targetRefName && options.definitions === '7093') {
      return {
        ok: true,
        body: {
          value: [{
            id: 620001,
            queueTime: '2026-12-16T08:00:00Z',
            startTime: '2026-12-16T08:01:00Z',
            finishTime: '2026-12-16T08:08:00Z',
            sourceVersion: '0123456789abcdef0123456789abcdef01234567',
            sourceBranch: pr.targetRefName,
            status: 'completed',
            result: 'succeeded',
            definition: { id: 7093, name: 'STG_Service_Module_BuzzPosPilot-CI' }
          }]
        }
      };
    }
    return { ok: true, body: { value: [] } };
  };

  try {
    const context = {};
    await lookup(context, { query: { prId: '123456' }, headers: {} });

    assert.equal(context.res.status, 200);
    assert.equal(context.res.body.recommended.ciName, 'STG_Service_Module_BuzzPosPilot-CI');
    assert.equal(context.res.body.recommended.ciId, '7093');
    assert.equal(context.res.body.recommended.cdId, '6068');
    assert.equal(context.res.body.result.status, 'mapped-only');
    assert.equal(context.res.body.detected.ci, null);
    assert.equal(buildQueries.some(query => query.branchName && query.definitions === '7093'), true);

    includeCurrentBuild = true;
    const contextWithBuild = {};
    await lookup(contextWithBuild, { query: { prId: '123456' }, headers: {} });
    assert.equal(contextWithBuild.res.body.recommended.ciName, 'STG_Service_Module_BuzzPosPilot-CI');
    assert.equal(contextWithBuild.res.body.detected.ci.id, 620001);
    assert.equal(contextWithBuild.res.body.result.status, 'matched');
  } finally {
    auth.parseClientPrincipal = originals.parseClientPrincipal;
    delegated.getValidAccessToken = originals.getValidAccessToken;
    ado.getPullRequest = originals.getPullRequest;
    ado.getBuildsForBranch = originals.getBuildsForBranch;
    ado.getPullRequestStatuses = originals.getPullRequestStatuses;
    ado.listBuilds = originals.listBuilds;
  }
});

test('commitFromBranch extracts the Git commit from a merge target branch', () => {
  assert.equal(
    helpers.commitFromBranch('MergeCodeProduction/20261113_1347_OP_API_Portal_Sales_FromVC53.02_Git_75977cb60b6504c1960841da4267617f9a2be7b6'),
    '75977cb60b6504c1960841da4267617f9a2be7b6'
  );
});

test('buildIdsFromStatuses extracts and deduplicates Azure DevOps build links', () => {
  assert.deepEqual(helpers.buildIdsFromStatuses([
    { targetUrl: 'https://dev.azure.com/example/_build/results?buildId=524855&view=results' },
    { targetUrl: 'https://dev.azure.com/example/_apis/build/builds/524523' },
    { targetUrl: 'https://dev.azure.com/example/_build/results?buildId=524855' }
  ]), ['524855', '524523']);
});

test('buildMatchesComponent recognizes BuzzPosPilot historical builds', () => {
  assert.equal(helpers.buildMatchesComponent({
    sourceBranch: 'refs/heads/MergeCodeProduction/TH/2026/ModuleandPlugin/BuzzPosPilot/20260519',
    definition: { name: 'STG_Service_Module_BuzzPosPilot-CI' }
  }, ['buzzpospilot']), true);
  assert.equal(helpers.buildMatchesComponent({
    sourceBranch: 'refs/heads/Helpdesk/release',
    definition: { name: 'STG_Net_Api_Helpdesk_docker-CI' }
  }, ['buzzpospilot']), false);
});

test('buildMatchesCountry rejects a pipeline from another partner country', () => {
  assert.equal(helpers.buildMatchesCountry({
    definition: { name: 'MY_Stg_AD-UserManagement-Worker-CI' }
  }, 'MY'), true);
  assert.equal(helpers.buildMatchesCountry({
    definition: { name: 'MY_Stg_AD-UserManagement-Worker-CI' }
  }, 'TH'), false);
  assert.equal(helpers.buildMatchesCountry({
    definition: { name: 'STG_Service_Module_BuzzPosPilot-CI' }
  }, 'TH'), true);
});

test('closestCompletedPr links each historical build to the latest preceding PR', () => {
  const result = helpers.closestCompletedPr({
    sourceBranch: 'refs/heads/target/buzzpospilot',
    queueTime: '2026-05-20T04:27:03Z'
  }, [
    { pullRequestId: 340731, targetRefName: 'refs/heads/target/buzzpospilot', closedDate: '2026-05-19T09:58:19Z' },
    { pullRequestId: 340856, targetRefName: 'refs/heads/target/buzzpospilot', closedDate: '2026-05-20T04:26:13Z' }
  ]);
  assert.equal(result.pullRequestId, 340856);
});

test('historical recommendation has its own result status', () => {
  assert.equal(helpers.classify({ ciName: 'STG_Service_Module_BuzzPosPilot-CI' }, null), 'mapped-only');
});

test('pickRelevantBuild does not substitute another CI or an out-of-window run', () => {
  const pr = {
    creationDate: '2026-06-01T00:00:00Z',
    closedDate: '2026-06-03T00:00:00Z',
    targetRefName: 'refs/heads/MergeCodeProduction/BuzzPosPilot'
  };
  const builds = [
    {
      id: 1,
      queueTime: '2026-06-02T00:00:00Z',
      definition: { name: 'STG_Net_Api.PointTransfer_docker-CI' }
    },
    {
      id: 2,
      queueTime: '2026-05-30T00:00:00Z',
      definition: { name: 'STG_Service_Module_BuzzPosPilot-CI' }
    }
  ];
  assert.equal(helpers.pickRelevantBuild(pr, builds, {
    ci: { name: 'STG_Service_Module_BuzzPosPilot-CI' }
  }), null);
});

test('pickRelevantBuild accepts only a CI from an explicit ambiguous component set', () => {
  const pr = {
    creationDate: '2026-06-01T00:00:00Z',
    closedDate: '2026-06-03T00:00:00Z',
    targetRefName: 'refs/heads/MergeCodeProduction/UserManagement'
  };
  const builds = [
    {
      id: 1,
      queueTime: '2026-06-02T01:00:00Z',
      definition: { name: 'Unrelated Pipeline-CI' }
    },
    {
      id: 2,
      queueTime: '2026-06-02T00:00:00Z',
      definition: { name: 'UserManagement API-CI' }
    }
  ];
  const result = helpers.pickRelevantBuild(pr, builds, {
    ci: { names: ['UserManagement API-CI', 'UserManagement Worker-CI'] }
  });
  assert.equal(result && result.id, 2);
});

test('PR status lookup does not fall back to a build outside the expected CI set', async () => {
  const originalGetStatuses = ado.getPullRequestStatuses;
  const originalGetBuildById = ado.getBuildById;
  ado.getPullRequestStatuses = async () => ({
    ok: true,
    body: {
      value: [
        { targetUrl: 'https://dev.azure.com/example/_build/results?buildId=1' },
        { targetUrl: 'https://dev.azure.com/example/_build/results?buildId=2' }
      ]
    }
  });
  ado.getBuildById = async id => ({
    ok: true,
    body: {
      id,
      definition: { name: id === '1' ? 'Unrelated Pipeline-CI' : 'UserManagement Worker-CI' }
    }
  });

  try {
    const match = await helpers.getDetectedBuildFromPrStatus('repo-id', { pullRequestId: 99 }, [
      'UserManagement API-CI', 'UserManagement Worker-CI'
    ], { accessToken: 'test-token' });
    const noMatch = await helpers.getDetectedBuildFromPrStatus('repo-id', { pullRequestId: 99 }, [
      'UserManagement API-CI'
    ], { accessToken: 'test-token' });

    assert.equal(match.build && match.build.id, '2');
    assert.equal(noMatch.build, null);
  } finally {
    ado.getPullRequestStatuses = originalGetStatuses;
    ado.getBuildById = originalGetBuildById;
  }
});

test('historical evidence excludes the current branch and links older builds to PRs', async () => {
  const originalListBuilds = ado.listBuilds;
  const originalListPrs = ado.getPullRequestsForTargetBranch;
  ado.listBuilds = async () => ({
    ok: true,
    body: {
      value: [
        {
          id: 562134,
          queueTime: '2026-08-10T08:00:00Z',
          sourceBranch: 'refs/heads/MergeCodeProduction/BuzzPosPilot/current',
          definition: { id: 7093, name: 'STG_Service_Module_BuzzPosPilot-CI' }
        },
        {
          id: 524855,
          queueTime: '2026-05-20T04:27:03Z',
          sourceBranch: 'refs/heads/MergeCodeProduction/BuzzPosPilot/previous',
          definition: { id: 7093, name: 'STG_Service_Module_BuzzPosPilot-CI' }
        },
        {
          id: 524523,
          queueTime: '2026-05-19T09:59:59Z',
          sourceBranch: 'refs/heads/MergeCodeProduction/BuzzPosPilot/previous',
          definition: { id: 7093, name: 'STG_Service_Module_BuzzPosPilot-CI' }
        }
      ]
    }
  });
  ado.getPullRequestsForTargetBranch = async () => ({
    ok: true,
    body: {
      value: [
        { pullRequestId: 340731, targetRefName: 'refs/heads/MergeCodeProduction/BuzzPosPilot/previous', closedDate: '2026-05-19T09:58:19Z' },
        { pullRequestId: 340856, targetRefName: 'refs/heads/MergeCodeProduction/BuzzPosPilot/previous', closedDate: '2026-05-20T04:26:13Z' }
      ]
    }
  });

  try {
    const result = await helpers.getHistoricalEvidence('repo-id', {
      pullRequestId: 355289,
      title: 'BuzzPosPilot merge',
      creationDate: '2026-08-10T06:00:00Z',
      repository: { name: 'Net' },
      sourceRefName: 'refs/heads/Merge/BuzzPosPilot/current',
      targetRefName: 'refs/heads/MergeCodeProduction/BuzzPosPilot/current'
    }, {
      ciName: 'STG_Service_Module_BuzzPosPilot-CI',
      ciId: '7093'
    }, { accessToken: 'test-token' });

    assert.equal(result.count, 2);
    assert.equal(result.confidence, 'high');
    assert.deepEqual(result.evidence.map(item => item.pr && item.pr.id), [340856, 340731]);
    assert.equal(result.evidence.some(item => item.build.id === 562134), false);
  } finally {
    ado.listBuilds = originalListBuilds;
    ado.getPullRequestsForTargetBranch = originalListPrs;
  }
});
