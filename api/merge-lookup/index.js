const ado = require('../shared/ado-client');
const STG_CI_CD_MAP = require('../shared/stg-ci-cd-map.json');
const {
  findMergePipelineRule,
  findStagingPipelineMappingByCi,
  findStagingMappingsByBranchComponent,
  findPossibleStagingPipelineMapping,
  buildCandidateTokens,
  getPartnerCountry,
  getPipelineCountry,
  isMergePr
} = require('../shared/merge-pipeline-map');

function shortBranch(refName) {
  return String(refName || '').replace(/^refs\/heads\//i, '');
}

function normalizeName(value) {
  return String(value || '').trim().toLowerCase();
}

function parsePrId(value) {
  const match = String(value || '').match(/\d+/);
  return match ? match[0] : '';
}

function getBuildDate(build) {
  return Date.parse(build && (build.queueTime || build.startTime || build.finishTime));
}

function commitFromBranch(branchName) {
  const match = String(branchName || '').match(/(?:^|[_-])Git[_-]([a-f0-9]{7,40})(?:$|[_-])/i);
  return match ? match[1].toLowerCase() : '';
}

function normalizeSearchText(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function searchFragments(value) {
  const text = String(value || '').trim();
  const fragments = [text];
  const opIndex = text.toLowerCase().indexOf('_op_');
  if (opIndex >= 0) fragments.push(text.slice(opIndex + 1));
  return [...new Set(fragments.map(normalizeSearchText).filter(Boolean))];
}

function componentSearchName(value) {
  const text = String(value || '');
  const match = text.match(/_OP_.*_([^_]+)_From/i);
  return match ? match[1] : '';
}

function componentSearchKind(value) {
  const text = String(value || '').toLowerCase();
  if (text.includes('_op_website_')) return 'web';
  if (text.includes('_op_service_') || text.includes('moduleandplugin')) return 'module';
  return '';
}

function pipelineMatchesKind(name, kind) {
  if (!kind) return true;
  const value = normalizeSearchText(name);
  return kind === 'web' ? value.includes('web') : value.includes('service') || value.includes('moduleplugin');
}

async function searchCiAcrossDefinitions(fragment, authOptions) {
  const name = componentSearchName(fragment);
  const kind = componentSearchKind(fragment);
  if (!name) return [];
  const definitions = await ado.listBuildDefinitions('', authOptions);
  const rows = definitions.ok && definitions.body && Array.isArray(definitions.body.value)
    ? definitions.body.value.filter(item => normalizeSearchText(item && item.name).includes(normalizeSearchText(name)) && pipelineMatchesKind(item && item.name, kind)) : [];
  const builds = [];
  for (const definition of rows.slice(0, 20)) {
    const result = await ado.listBuilds({ definitions: definition.id, top: 200, accessToken: authOptions.accessToken });
    if (result.ok && result.body && Array.isArray(result.body.value)) builds.push(...result.body.value);
  }
  let matches = buildCiSearchRows(builds, fragment, kind);
  if (!matches.length) {
    const fallback = await ado.listBuilds({
      top: 10000,
      minTime: new Date(Date.now() - 730 * 24 * 60 * 60 * 1000).toISOString(),
      accessToken: authOptions.accessToken
    });
    if (fallback.ok) matches = buildCiSearchRows(fallback.body && fallback.body.value, fragment, kind);
  }
  if (!matches.length) {
    const needle = normalizeSearchText(componentSearchName(fragment));
    matches = (Array.isArray(STG_CI_CD_MAP) ? STG_CI_CD_MAP : [])
      .filter(item => normalizeSearchText(item && item.ciName).includes(needle) && pipelineMatchesKind(item && item.ciName, kind))
      .slice(0, 20)
      .map(item => ({
        id: '', name: item.ciName || '', definitionId: item.ciId || '', buildNumber: '',
        branch: '', sourceVersion: '', repository: 'Mapping CSV', status: 'mapped', result: '',
        finishTime: '', url: item.ciId ? 'https://dev.azure.com/Buzzebees/Buzzebees/_build?definitionId=' + encodeURIComponent(item.ciId) + '&_a=summary' : ''
      }));
  }
  return matches;
}

function buildCiSearchRows(builds, fragment, kind) {
  const needles = searchFragments(fragment);
  return (Array.isArray(builds) ? builds : []).filter(build => {
    if (kind && !pipelineMatchesKind(build && build.definition && build.definition.name, kind)) return false;
    const haystack = [build && build.buildNumber, build && build.sourceBranch,
      build && build.definition && build.definition.name,
      build && build.repository && build.repository.name].map(normalizeSearchText).join(' ');
    return needles.some(needle => haystack.includes(needle));
  }).slice(0, 50).map(build => ({
    id: build.id || '',
    name: build.definition && build.definition.name || '',
    definitionId: build.definition && build.definition.id || '',
    buildNumber: build.buildNumber || '',
    branch: String(build.sourceBranch || '').replace(/^refs\/heads\//i, ''),
    sourceVersion: build.sourceVersion || '',
    repository: build.repository && (build.repository.name || build.repository.id) || '',
    status: build.status || '',
    result: build.result || '',
    finishTime: build.finishTime || '',
    url: build._links && build._links.web && build._links.web.href || ''
  }));
}

function pickRelevantBuild(pr, builds, rule) {
  const values = Array.isArray(builds) ? builds : [];
  const openedAt = Date.parse(pr && pr.creationDate);
  const closedAt = Date.parse(pr && (pr.closedDate || pr.completionDate));
  const upperBound = Number.isFinite(closedAt) ? closedAt + 60 * 60 * 1000 : Date.now() + 60 * 60 * 1000;
  const expectedCiNames = rule && rule.ci
    ? [...new Set([rule.ci.name, ...(Array.isArray(rule.ci.names) ? rule.ci.names : [])]
      .filter(Boolean).map(normalizeName))]
    : [];
  const expectedCommit = commitFromBranch(pr && pr.targetRefName);

  const relevant = values
    .filter(build => {
      const date = getBuildDate(build);
      return Number.isFinite(date) &&
        (!Number.isFinite(openedAt) || date >= openedAt) &&
        date <= upperBound;
    })
    .sort((a, b) => getBuildDate(b) - getBuildDate(a));

  const hasTimeBounds = Number.isFinite(openedAt) || Number.isFinite(closedAt);
  const candidates = relevant.length
    ? relevant
    : hasTimeBounds
    ? []
    : values
      .filter(build => Number.isFinite(getBuildDate(build)))
      .sort((a, b) => getBuildDate(b) - getBuildDate(a));

  if (!candidates.length) return null;

  if (expectedCommit) {
    const exactCommit = candidates.find(build =>
      String(build && build.sourceVersion || '').toLowerCase().startsWith(expectedCommit) &&
      (!expectedCiNames.length || expectedCiNames.includes(normalizeName(build && build.definition && build.definition.name)))
    );
    if (exactCommit) return exactCommit;
  }

  if (expectedCiNames.length) {
    const exact = candidates.find(build =>
      expectedCiNames.includes(normalizeName(build && build.definition && build.definition.name))
    );
    if (exact) return exact;
    return null;
  }

  return candidates[0];
}

function adoErrorDto(result) {
  if (!result || result.ok) return null;
  const body = result.body || {};
  return {
    status: Number(result.status) || 0,
    message: String(body.message || body.error && body.error.message || body.error || 'Azure DevOps lookup failed')
  };
}

async function getDetectedBuild(repositoryId, branchName, pr, rule, authOptions) {
  if (!repositoryId || !branchName) return { branch: '', build: null, count: 0 };
  const ci = rule && rule.ci || {};
  const definitionIds = [...new Set([ci.id, ...(Array.isArray(ci.ids) ? ci.ids : [])]
    .filter(Boolean).map(String))];
  const result = definitionIds.length
    ? await ado.listBuilds({
      repositoryId,
      branchName,
      definitions: definitionIds.join(','),
      top: 20,
      accessToken: authOptions && authOptions.accessToken
    })
    : await ado.getBuildsForBranch(repositoryId, branchName, 20, authOptions);
  if (!result.ok) return { branch: branchName, build: null, count: 0, error: adoErrorDto(result) };
  const builds = Array.isArray(result.body && result.body.value) ? result.body.value : [];
  return {
    branch: branchName,
    build: pickRelevantBuild(pr, builds, rule),
    count: builds.length
  };
}

function parseBuildId(value) {
  const text = String(value || '');
  const match = text.match(/[?&]buildId=(\d+)/i) || text.match(/\/builds\/(\d+)/i);
  return match ? match[1] : '';
}

function buildIdsFromStatuses(statuses) {
  const values = Array.isArray(statuses) ? statuses : [];
  return [...new Set(values.map(status =>
    parseBuildId(status && status.targetUrl) ||
    parseBuildId(status && status.description) ||
    parseBuildId(status && status.context && status.context.name)
  ).filter(Boolean))];
}

async function getDetectedBuildFromPrStatus(repositoryId, pr, expectedCiName, authOptions) {
  const statusResult = await ado.getPullRequestStatuses(repositoryId, pr.pullRequestId, authOptions);
  if (!statusResult.ok) return { build: null, error: adoErrorDto(statusResult), buildIds: [] };
  const statuses = Array.isArray(statusResult.body && statusResult.body.value)
    ? statusResult.body.value
    : [];
  const buildIds = buildIdsFromStatuses(statuses);
  const builds = [];
  for (const buildId of buildIds.slice(0, 5)) {
    const buildResult = await ado.getBuildById(buildId, authOptions);
    if (buildResult.ok && buildResult.body && buildResult.body.id) {
      builds.push(buildResult.body);
    }
  }
  const expectedCiNames = (Array.isArray(expectedCiName) ? expectedCiName : [expectedCiName])
    .filter(Boolean)
    .map(normalizeName);
  const exact = expectedCiNames.length && builds.find(build =>
    expectedCiNames.includes(normalizeName(build && build.definition && build.definition.name))
  );
  return { build: exact || (!expectedCiNames.length ? builds[0] : null) || null, buildIds };
}

function buildToDto(build, branchName) {
  if (!build) return null;
  return {
    id: build.id || '',
    name: build.definition && build.definition.name || '',
    definitionId: build.definition && build.definition.id || '',
    status: build.status || '',
    result: build.result || '',
    queueTime: build.queueTime || '',
    startTime: build.startTime || '',
    finishTime: build.finishTime || '',
    sourceVersion: build.sourceVersion || '',
    branch: shortBranch(branchName),
    url: build._links && build._links.web && build._links.web.href || ''
  };
}

function getPrWebUrl(pr) {
  return pr && pr.repository && pr.repository.webUrl
    ? pr.repository.webUrl + '/pullrequest/' + pr.pullRequestId
    : pr && pr.url || '';
}

function historicalMinTime(pr) {
  const created = Date.parse(pr && pr.creationDate);
  const anchor = Number.isFinite(created) ? created : Date.now();
  return new Date(anchor - 548 * 24 * 60 * 60 * 1000).toISOString();
}

function buildMatchesComponent(build, tokens) {
  const haystack = normalizeName([
    build && build.sourceBranch,
    build && build.definition && build.definition.name
  ].filter(Boolean).join(' ')).replace(/[^a-z0-9]+/g, '');
  return (tokens || []).some(token => token.length >= 5 && haystack.includes(token));
}

function buildMatchesCountry(build, countryCode) {
  if (!countryCode) return true;
  return getPipelineCountry({
    ciName: build && build.definition && build.definition.name || '',
    ciFolder: build && build.definition && build.definition.path || ''
  }).code === countryCode;
}

function closestCompletedPr(build, pullRequests) {
  const buildTime = getBuildDate(build);
  const branch = normalizeName(build && build.sourceBranch);
  return (Array.isArray(pullRequests) ? pullRequests : [])
    .filter(item => normalizeName(item && item.targetRefName) === branch)
    .filter(item => {
      const closed = Date.parse(item && (item.closedDate || item.completionDate));
      return !Number.isFinite(buildTime) || !Number.isFinite(closed) || closed <= buildTime + 5 * 60 * 1000;
    })
    .sort((a, b) => Date.parse(b.closedDate || b.completionDate || 0) - Date.parse(a.closedDate || a.completionDate || 0))[0] || null;
}

async function getHistoricalEvidence(repositoryId, pr, mapping, authOptions) {
  if (!repositoryId || !mapping || !(mapping.ciId || mapping.ciName)) {
    return { evidence: [], count: 0, confidence: '', error: null };
  }
  const tokens = buildCandidateTokens(pr);
  const country = getPartnerCountry(pr);
  if (!tokens.length) return { evidence: [], count: 0, confidence: '', error: null };

  const buildResult = await ado.listBuilds({
    repositoryId,
    definitions: mapping.ciId || '',
    minTime: historicalMinTime(pr),
    top: 100,
    accessToken: authOptions && authOptions.accessToken
  });
  if (!buildResult.ok) {
    return { evidence: [], count: 0, confidence: '', error: adoErrorDto(buildResult) };
  }

  const builds = (Array.isArray(buildResult.body && buildResult.body.value) ? buildResult.body.value : [])
    .filter(build => !mapping.ciName || normalizeName(build && build.definition && build.definition.name) === normalizeName(mapping.ciName))
    .filter(build => buildMatchesComponent(build, tokens))
    .filter(build => buildMatchesCountry(build, country.code))
    .filter(build => {
      const branch = normalizeName(build && build.sourceBranch);
      return branch !== normalizeName(pr && pr.sourceRefName) &&
        branch !== normalizeName(pr && pr.targetRefName);
    })
    .sort((a, b) => getBuildDate(b) - getBuildDate(a));
  if (!builds.length) return { evidence: [], count: 0, confidence: '', error: null };

  const branches = [...new Set(builds.slice(0, 6).map(build => build.sourceBranch).filter(Boolean))];
  const prResults = await Promise.all(branches.map(branch =>
    ado.getPullRequestsForTargetBranch(repositoryId, branch, 20, authOptions)
  ));
  const pullRequests = prResults.flatMap(result =>
    result.ok && Array.isArray(result.body && result.body.value) ? result.body.value : []
  );
  const evidence = builds.slice(0, 6).map(build => {
    const matchedPr = closestCompletedPr(build, pullRequests);
    return {
      build: buildToDto(build, build.sourceBranch),
      pr: matchedPr ? {
        id: matchedPr.pullRequestId,
        title: matchedPr.title || '',
        closedDate: matchedPr.closedDate || '',
        url: getPrWebUrl(matchedPr)
      } : null
    };
  });
  const distinctPrIds = new Set(evidence.map(item => item.pr && item.pr.id).filter(Boolean));
  const confidence = distinctPrIds.size >= 2 || evidence.length >= 2 ? 'high' : 'medium';
  return { evidence, count: builds.length, confidence, error: null };
}

function classify(recommended, detected) {
  const mappedCi = recommended && recommended.ciName;
  const detectedCi = detected && detected.name;
  if (mappedCi && detectedCi && normalizeName(mappedCi) === normalizeName(detectedCi)) return 'matched';
  if (mappedCi && detectedCi) return 'mismatch';
  if (mappedCi) return 'mapped-only';
  if (detectedCi) return 'detected-only';
  return 'not-found';
}

module.exports = async function (context, req) {
  const responseHeaders = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  };
  function jsonResponse(status, body) {
    context.res = { status, headers: responseHeaders, body };
  }

  const prId = parsePrId(req.query && req.query.prId);
  const mergeCodeInput = String(req.query && req.query.mergeCode || '').trim();
  const mergeCode = mergeCodeInput.replace(/^refs\/heads\//i, '').trim();
  if (!prId && !mergeCode) {
    jsonResponse(400, { ok: false, error: 'PR ID or MergeCode target branch is required' });
    return;
  }

  try {
    const auth = require('../shared/auth');
    const principal = auth.parseClientPrincipal(req.headers);
    if (!principal) {
      jsonResponse(401, { ok: false, error: 'Authentication required' });
      return;
    }

    const delegated = require('../shared/ado-user-token');
    const userToken = await delegated.getValidAccessToken(req, principal, { allowStoreRecovery: true });
    if (!userToken.ok) {
      jsonResponse(userToken.status || 428, {
        ok: false,
        error: userToken.error || 'Azure DevOps connection required',
        detail: userToken.detail || '',
        connectUrl: '/api/ado-auth-start?returnTo=/merge.html'
      });
      return;
    }
    if (userToken.setCookie) responseHeaders['Set-Cookie'] = userToken.setCookie;
    const userAuth = { accessToken: userToken.accessToken };

    let resolvedPrId = prId;
    if (!resolvedPrId && mergeCode) {
      const targetRef = 'refs/heads/' + mergeCode;
      const listResult = await ado.getPullRequestsForTargetBranch('Net', targetRef, 100, userAuth);
      const rows = listResult.ok && listResult.body && Array.isArray(listResult.body.value)
        ? listResult.body.value
        : [];
      const exact = rows.find(item => String(item && item.targetRefName || '').replace(/^refs\/heads\//i, '') === mergeCode);
      resolvedPrId = exact && exact.pullRequestId ? String(exact.pullRequestId) : '';
      if (!resolvedPrId) {
        const ciResults = await searchCiAcrossDefinitions(mergeCode, userAuth);
        if (ciResults.length) {
          jsonResponse(200, { ok: true, mode: 'ci-search', query: mergeCode, results: ciResults });
          return;
        }
        jsonResponse(listResult.ok ? 404 : 502, {
          ok: false,
          error: listResult.ok ? 'No Pull Request found for this MergeCode target branch' : 'Azure DevOps MergeCode lookup failed',
          mergeCode,
          detail: listResult.ok ? null : listResult.body || null
        });
        return;
      }
    }
    const prResp = await ado.getPullRequest(resolvedPrId, userAuth);
    if (!prResp.ok) {
      const adoStatus = Number(prResp.status);
      const status = adoStatus === 401
        ? 428
        : [403, 404].includes(adoStatus)
        ? adoStatus
        : 502;
      const errors = {
        428: 'Azure DevOps connection is no longer valid',
        403: 'Your Azure DevOps account cannot access this Pull Request',
        404: 'Pull Request not found'
      };
      jsonResponse(status, {
        ok: false,
        error: errors[status] || 'Azure DevOps lookup failed',
        adoStatus: adoStatus || null,
        detail: prResp.body || null,
        connectUrl: status === 428 ? '/api/ado-auth-start?returnTo=/merge.html' : undefined
      });
      return;
    }
    if (!prResp.body || !prResp.body.pullRequestId) {
      jsonResponse(502, {
        ok: false,
        error: 'Azure DevOps returned an invalid Pull Request response'
      });
      return;
    }

    const pr = prResp.body;
    const repositoryId = pr.repository && pr.repository.id;
    const rule = findMergePipelineRule(pr);
    const partnerCountry = getPartnerCountry(pr);
    const componentCandidates = !rule ? findStagingMappingsByBranchComponent(pr) : [];
    const componentMapping = componentCandidates.length === 1 ? componentCandidates[0] : null;
    const branchCandidate = !rule
      ? componentMapping || (componentCandidates.length > 1 ? null : findPossibleStagingPipelineMapping(pr))
      : null;

    // Once a component candidate is known, prefer an exact build from the
    // target branch that belongs to that CI. Without this constraint the
    // latest build on a merge branch can belong to a different Web/API
    // pipeline and contaminate the evidence shown to the user.
    const ruleCiMapping = rule && rule.ci && rule.ci.name
      ? findStagingPipelineMappingByCi(rule.ci.name, pr)
      : null;
    const buildExpectation = rule ? {
      ...rule,
      ci: { ...rule.ci, id: rule.ci && rule.ci.id || ruleCiMapping && ruleCiMapping.ciId || '' }
    } : (branchCandidate
      ? { ci: { name: branchCandidate.ciName, id: branchCandidate.ciId } }
      : componentCandidates.length > 1
      ? { ci: {
        names: [...new Set(componentCandidates.map(item => item.ciName).filter(Boolean))],
        ids: [...new Set(componentCandidates.map(item => item.ciId).filter(Boolean))]
      } }
      : null);
    let detectedTarget = await getDetectedBuild(repositoryId, pr.targetRefName, pr, buildExpectation, userAuth);
    let detectedSource = { branch: pr.sourceRefName, build: null, count: 0 };
    let detected = detectedTarget;
    if (!detectedTarget.build && pr.sourceRefName) {
      detectedSource = await getDetectedBuild(repositoryId, pr.sourceRefName, pr, buildExpectation, userAuth);
      detected = detectedSource.build ? detectedSource : detectedTarget;
    }

    let detectedPrStatus = { build: null, buildIds: [] };
    if (!detected.build) {
      const expectedCiName = rule && rule.ci && rule.ci.name || branchCandidate && branchCandidate.ciName ||
        (componentCandidates.length > 1 ? [...new Set(componentCandidates.map(item => item.ciName).filter(Boolean))] : '');
      detectedPrStatus = await getDetectedBuildFromPrStatus(repositoryId, pr, expectedCiName, userAuth);
      if (detectedPrStatus.build) {
        detected = {
          branch: detectedPrStatus.build.sourceBranch || '',
          build: detectedPrStatus.build,
          count: 1,
          origin: 'pr-status'
        };
      }
    }

    const detectedBuild = buildToDto(detected.build, detected.branch);
    const detectedCountry = detectedBuild
      ? getPipelineCountry({ ciName: detectedBuild.name })
      : { code: '', name: '', inferred: false };
    const stgMapping = !rule && detectedBuild
      ? findStagingPipelineMappingByCi(detectedBuild.name, pr)
      : null;
    const historical = !rule && !detectedBuild && !stgMapping && branchCandidate
      ? await getHistoricalEvidence(repositoryId, pr, branchCandidate, userAuth)
      : { evidence: [], count: 0, confidence: '', error: null };
    const historicalMatch = historical.evidence.length > 0;
    const recommended = rule ? {
      source: 'branch-rule',
      ciName: rule.ci && rule.ci.name || '',
      cdName: rule.cd && rule.cd.name || '',
      environment: rule.environment || '',
      confidence: rule.confidence || '',
      country: partnerCountry,
      note: 'Recommended by branch mapping rule'
    } : componentMapping ? {
      source: 'branch-component-map',
      ciName: componentMapping.ciName || '',
      cdName: componentMapping.cdName || '',
      ciId: componentMapping.ciId || '',
      ciFolder: componentMapping.ciFolder || '',
      cdId: componentMapping.cdId || '',
      cdPath: componentMapping.cdPath || '',
      environment: 'STG',
      confidence: 'high',
      country: partnerCountry,
      note: 'Matched the named component in the PR target branch to the Staging CI/CD mapping'
    } : stgMapping ? {
      source: 'staging-csv',
      ciName: stgMapping.ciName || '',
      cdName: stgMapping.cdName || '',
      ciId: stgMapping.ciId || '',
      ciFolder: stgMapping.ciFolder || '',
      cdId: stgMapping.cdId || '',
      cdPath: stgMapping.cdPath || '',
      environment: 'STG',
      confidence: 'high',
      country: partnerCountry,
      note: 'Recommended by Staging CI/CD mapping CSV'
    } : historicalMatch ? {
      source: 'historical-builds',
      ciName: branchCandidate.ciName || '',
      cdName: branchCandidate.cdName || '',
      ciId: branchCandidate.ciId || '',
      ciFolder: branchCandidate.ciFolder || '',
      cdId: branchCandidate.cdId || '',
      cdPath: branchCandidate.cdPath || '',
      environment: 'STG',
      confidence: historical.confidence || 'medium',
      country: partnerCountry,
      note: 'Verified from previous build runs for the same branch component'
    } : null;
    const possible = !recommended && branchCandidate ? {
      source: 'branch-name-candidate',
      ciName: branchCandidate.ciName || '',
      cdName: branchCandidate.cdName || '',
      ciId: branchCandidate.ciId || '',
      ciFolder: branchCandidate.ciFolder || '',
      cdId: branchCandidate.cdId || '',
      cdPath: branchCandidate.cdPath || '',
      environment: 'STG',
      confidence: 'medium',
      country: partnerCountry,
      note: 'Possible CI/CD inferred from component names in the PR branches. Please verify before use.'
    } : null;
    const lookupErrors = [
      detectedTarget.error ? { source: 'target-branch-builds', ...detectedTarget.error } : null,
      detectedSource.error ? { source: 'source-branch-builds', ...detectedSource.error } : null,
      detectedPrStatus.error ? { source: 'pr-statuses', ...detectedPrStatus.error } : null,
      historical.error ? { source: 'historical-builds', ...historical.error } : null
    ].filter(Boolean);
    const countryMismatch = partnerCountry.code && detectedBuild && detectedCountry.code !== partnerCountry.code;
    const status = countryMismatch
      ? 'country-mismatch'
      : historicalMatch
      ? 'historical'
      : recommended || detectedBuild
      ? classify(recommended, detectedBuild)
      : componentCandidates.length > 1
      ? 'ambiguous'
      : possible
      ? 'possible'
      : lookupErrors.length
      ? 'unavailable'
      : 'not-found';
    const webUrl = getPrWebUrl(pr);
    let ciSearch = [];
    if (mergeCode) {
      ciSearch = await searchCiAcrossDefinitions(mergeCode, userAuth);
    }

    jsonResponse(200, {
        ok: true,
        ciSearch: mergeCode ? { query: mergeCode, results: ciSearch } : null,
        pr: {
          id: pr.pullRequestId,
          title: pr.title || '',
          repository: pr.repository && pr.repository.name || '',
          sourceBranch: shortBranch(pr.sourceRefName),
          targetBranch: shortBranch(pr.targetRefName),
          status: pr.status || '',
          mergeStatus: pr.mergeStatus || '',
          createdBy: pr.createdBy && pr.createdBy.displayName || '',
          creationDate: pr.creationDate || '',
          closedDate: pr.closedDate || '',
          url: webUrl,
          country: partnerCountry,
          isMergePr: isMergePr(pr)
        },
        mapping: rule ? {
          matched: true,
          key: rule.key,
          label: rule.label,
          environment: rule.environment,
          confidence: rule.confidence,
          country: partnerCountry,
          source: 'branch-rule'
        } : componentMapping ? {
          matched: true,
          key: 'branch-component:' + (componentMapping.ciName || ''),
          label: componentMapping.ciName || '',
          environment: 'STG',
          confidence: 'high',
          country: partnerCountry,
          source: 'branch-component-map'
        } : componentCandidates.length > 1 && !detectedBuild ? {
          matched: false,
          ambiguous: true,
          confidence: 'low',
          country: partnerCountry,
          source: 'branch-component-map'
        } : stgMapping ? {
          matched: true,
          key: 'staging-csv:' + (stgMapping.ciName || ''),
          label: stgMapping.ciName || '',
          environment: 'STG',
          confidence: 'high',
          country: partnerCountry,
          source: 'staging-csv'
        } : historicalMatch ? {
          matched: true,
          key: 'historical:' + (branchCandidate.ciName || ''),
          label: branchCandidate.ciName || '',
          environment: 'STG',
          confidence: historical.confidence || 'medium',
          country: partnerCountry,
          source: 'historical-builds'
        } : {
          matched: false
        },
        recommended,
        possible,
        componentCandidates: componentCandidates.length > 1 ? componentCandidates.map(item => ({
          ciName: item.ciName || '',
          cdName: item.cdName || '',
          ciId: item.ciId || '',
          cdId: item.cdId || ''
        })) : [],
        detected: {
          ci: detectedBuild,
          targetBuildCount: detectedTarget.count,
          sourceBuildCount: detectedSource.count,
          prStatusBuildIds: detectedPrStatus.buildIds,
          country: detectedCountry,
          origin: detected.origin || (detectedBuild ? 'branch' : '')
        },
        evidence: {
          searchOrder: ['branch-rule', 'branch-component-map', 'target-branch', 'source-branch', 'pr-status', 'historical-builds', 'fuzzy-candidate'],
          targetBranch: { branch: shortBranch(pr.targetRefName), expectedCommit: commitFromBranch(pr.targetRefName), buildCount: detectedTarget.count, buildFound: !!detectedTarget.build, commitMatched: !!(detectedBuild && commitFromBranch(pr.targetRefName) && String(detectedBuild.sourceVersion || '').toLowerCase().startsWith(commitFromBranch(pr.targetRefName))), error: detectedTarget.error || null },
          sourceBranch: { branch: shortBranch(pr.sourceRefName), buildCount: detectedSource.count, buildFound: !!detectedSource.build, error: detectedSource.error || null },
          prStatus: { buildIds: detectedPrStatus.buildIds, buildFound: !!detectedPrStatus.build },
          selected: detectedBuild
            ? (detected.origin || 'branch')
            : historicalMatch
            ? 'historical-builds'
            : componentCandidates.length > 1
            ? 'component-ambiguous'
            : componentMapping
            ? 'branch-component-map'
            : possible
            ? 'component-candidate'
            : 'none'
        },
        historical: {
          count: historical.count,
          confidence: historical.confidence,
          evidence: historical.evidence
        },
        lookupErrors,
        result: {
          status,
          message: {
            matched: 'Recommended CI matches detected build run',
            mismatch: 'Recommended CI is different from detected build run',
            'mapped-only': 'Found mapping rule, but no relevant build run was detected yet',
            'detected-only': 'Detected a build run, but no mapping rule matched this PR',
            'country-mismatch': 'Detected CI/CD country is different from the PR partner country',
            ambiguous: 'The PR target branch matches multiple CI/CD mappings; verify the pipeline before use',
            historical: 'CI/CD was verified from previous build runs for the same component',
            possible: 'No build evidence was found, but possible CI/CD was inferred from the PR branches',
            unavailable: 'Azure DevOps build history could not be read',
            'not-found': 'No mapping rule or build run was found'
          }[status] || status
        }
      });
  } catch (err) {
    context.log && context.log.error && context.log.error(err);
    jsonResponse(500, {
        ok: false,
        error: err.message || 'Merge lookup failed'
      });
  }
};

module.exports._test = {
  commitFromBranch,
  parseBuildId,
  buildIdsFromStatuses,
  getDetectedBuildFromPrStatus,
  buildMatchesComponent,
  buildMatchesCountry,
  closestCompletedPr,
  getHistoricalEvidence,
  pickRelevantBuild,
  classify
};
