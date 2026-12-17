const STG_CI_CD_MAP = require('./stg-ci-cd-map.json');

const PARTNER_COUNTRIES = Object.freeze({
  TH: 'Thailand',
  VN: 'Vietnam',
  MY: 'Malaysia',
  PH: 'Philippines',
  ID: 'Indonesia'
});

const MERGE_PIPELINE_RULES = [
  {
    key: 'wallet-backoffice-v28',
    label: 'Wallet BackOffice V28 VM',
    repository: 'Net',
    sourceIncludes: ['Merge/POP/WalletBackofficeBzbs/'],
    targetIncludes: ['MergeCodeProduction/TH/2026/BackOfficeEWalletTHVM/'],
    environment: 'STG',
    confidence: 'high',
    ci: {
      name: 'STG_Net_Service_Wallet_BackOffice_VM-CI'
    },
    cd: {
      name: 'Stg service Wallet BackOffice V28 VM CD'
    }
  },
  {
    key: 'service-api1-center-v27',
    label: 'Service Api1 Center V27',
    repository: 'Net',
    sourceIncludes: ['UserStory/Poppper/SIN-Merge-apiservicecenter'],
    targetIncludes: ['MergeCodeProduction/TH/2025/ServiceApi1CenterV27/'],
    environment: 'STG',
    confidence: 'high',
    ci: {
      name: 'STG_Net_APICenter1_service-CI'
    },
    cd: {
      name: 'stg service apicenter1 CD'
    }
  },
  {
    key: 'static-website-sales-portal',
    label: 'Static Website Sales Portal',
    repository: 'Net_Product_Sales_Portal_Web',
    sourceIncludes: ['MergeCode/'],
    targetIncludes: ['MergeCodeProduction/'],
    environment: 'STG',
    confidence: 'high',
    ci: {
      name: 'Stg_Net_Product_Sales_Portal_Web_static-CI'
    },
    cd: {
      name: 'None (CI Only / Static Web Apps)'
    }
  },
  {
    key: 'net-web-rulebasedengine',
    label: 'Net Web RuleBasedEngine',
    repository: 'Net_Web_RuleBasedEngine',
    sourceIncludes: ['merge_', 'MergeCode/'],
    targetIncludes: ['MergeCodeProduction/'],
    environment: 'STG',
    confidence: 'high',
    ci: {
      name: 'STG_Net_Web_RuleBasedEngine-CI'
    },
    cd: {
      name: 'stg web rulebasedengine CD'
    }
  },
  {
    key: 'net-web-gaysorn-docker',
    label: 'Net Web Gaysorn Docker',
    repository: 'Net_Web_Gaysorn',
    targetIncludes: ['_OP_Website_Gaysorn_Docker_'],
    environment: 'STG',
    confidence: 'high',
    ci: {
      name: 'STG_Net_Web_Gaysorn_docker-CI'
    },
    cd: {
      name: 'stg web gaysorn docker CD'
    }
  }
];

function normalize(value) {
  return String(value || '')
    .replace(/^refs\/heads\//i, '')
    .trim()
    .toLowerCase();
}

function containsAny(value, patterns) {
  const target = normalize(value);
  return (patterns || []).some(pattern => target.includes(normalize(pattern)));
}

function repositoryMatches(rule, repositoryName) {
  if (!rule.repository) return true;
  return normalize(rule.repository) === normalize(repositoryName);
}

function findMergePipelineRule(pr) {
  const repoName = pr && pr.repository ? pr.repository.name : '';
  const sourceBranch = pr && pr.sourceRefName;
  const targetBranch = pr && pr.targetRefName;

  return MERGE_PIPELINE_RULES.find(rule =>
    repositoryMatches(rule, repoName) &&
    (!rule.sourceIncludes || !rule.sourceIncludes.length || containsAny(sourceBranch, rule.sourceIncludes)) &&
    (!rule.targetIncludes || !rule.targetIncludes.length || containsAny(targetBranch, rule.targetIncludes))
  ) || null;
}

function isOverseasPr(pr) {
  return /overseas/i.test([pr && pr.sourceRefName, pr && pr.targetRefName].filter(Boolean).join(' '));
}

function mappingMatchesOverseas(item, pr) {
  if (String(item && item.ciId) === '6918' && getPartnerCountry(pr).code === 'ID') {
    return String(item.cdId) === '6508';
  }
  if (String(item && item.ciId) === '6204' && getPartnerCountry(pr).code === 'VN') {
    return String(item.cdId) === '5206';
  }
  return /overseas/i.test([item && item.cdName, item && item.cdPath].filter(Boolean).join(' ')) === isOverseasPr(pr);
}

function findStagingPipelineMappingByCi(ciName, pr) {
  const target = normalize(ciName);
  if (!target) return null;
  const matches = (Array.isArray(STG_CI_CD_MAP) ? STG_CI_CD_MAP : []).filter(item =>
    normalize(item && item.ciName) === target
  );
  return matches.find(item => pr && mappingMatchesOverseas(item, pr)) || matches[0] || null;
}

function normalizeForCandidate(value) {
  return normalize(value).replace(/[^a-z0-9]+/g, '');
}

function countryCodeFromText(value) {
  const match = String(value || '').toUpperCase().match(/(?:^|[^A-Z0-9])(TH|VN|MY|PH|ID)(?=$|[^A-Z0-9])/);
  return match ? match[1] : '';
}

function getPartnerCountry(pr) {
  const sources = [
    ['target-branch', pr && pr.targetRefName],
    ['title', pr && pr.title],
    ['source-branch', pr && pr.sourceRefName]
  ];
  for (const [source, value] of sources) {
    const code = countryCodeFromText(value);
    if (code) return { code, name: PARTNER_COUNTRIES[code], source };
  }
  return { code: '', name: '', source: '' };
}

function getPipelineCountry(item) {
  const explicitCode = countryCodeFromText([
    item && item.ciName,
    item && item.cdName,
    item && item.ciFolder,
    item && item.cdPath
  ].filter(Boolean).join(' '));
  const code = explicitCode || 'TH';
  return { code, name: PARTNER_COUNTRIES[code], inferred: !explicitCode };
}

const GENERIC_CANDIDATE_TOKENS = new Set([
  'net', 'node', 'react', 'web', 'api', 'service', 'services', 'module', 'plugin',
  'moduleandplugin', 'merge', 'mergecode', 'mergecodeproduction', 'production',
  'staging', 'stage', 'stg', 'master', 'main', 'develop', 'development', 'overseas', 'th',
  'docker', 'vm', 'earth', 'dol', 'poppper', 'userstory', 'bug', 'fix', 'into', 'branch'
]);

const GENERIC_COMPONENT_TOKENS = new Set([
  'api', 'backoffice', 'campaign', 'docker', 'management', 'module', 'portal',
  'product', 'service', 'sales', 'website', 'web', 'worker'
]);

function candidateParts(value) {
  return normalize(value)
    .split(/[^a-z0-9]+/)
    .map(normalizeForCandidate)
    .filter(token => token && token.length >= 4)
    .filter(token => !GENERIC_CANDIDATE_TOKENS.has(token))
    .filter(token => !/^\d+$/.test(token))
    .filter(token => !/^[a-f0-9]{12,}$/.test(token))
    .filter(token => !/^from(vc|git)/.test(token));
}

function buildCandidateTokens(pr) {
  const repo = pr && pr.repository ? pr.repository.name : '';
  const rawTokens = [
    ...candidateParts(pr && pr.sourceRefName),
    ...candidateParts(pr && pr.targetRefName),
    ...candidateParts(pr && pr.title),
    ...candidateParts(repo),
    repo.replace(/^net[_\-.]?project[_\-.]?/i, ''),
    repo.replace(/^node[_\-.]?project[_\-.]?/i, ''),
    repo.replace(/^react[_\-.]?web[_\-.]?/i, '')
  ];
  const tokens = [...new Set(rawTokens
    .map(normalizeForCandidate)
    .filter(token => token && token.length >= 4)
    .filter(token => !GENERIC_CANDIDATE_TOKENS.has(token))
    .filter(token => !/^\d+$/.test(token))
    .filter(token => !/^[a-f0-9]{12,}$/.test(token)))];
  const componentText = normalize([repo, pr && pr.sourceRefName, pr && pr.targetRefName, pr && pr.title].join(' '));
  if (/api/.test(componentText)) tokens.push('__component_api');
  if (/web|website/.test(componentText)) tokens.push('__component_web');
  return [...new Set(tokens)].sort((a, b) => b.length - a.length);
}

function scoreStagingCandidate(item, tokens, countryCode, targetBranch) {
  const pipelineCountry = getPipelineCountry(item);
  if (countryCode && pipelineCountry.code !== countryCode) return 0;
  const ci = normalizeForCandidate(item && item.ciName);
  const cd = normalizeForCandidate(item && item.cdName);
  if (!ci) return 0;
  let score = 0;
  let matchedTokens = 0;
  let namedComponentMatch = false;
  const target = normalizeForCandidate(targetBranch);
  for (const token of tokens) {
    if (token === '__component_api') {
      if (ci.includes('api')) score += 100;
      if (ci.includes('web')) score -= 40;
      continue;
    }
    if (token === '__component_web') {
      if (ci.includes('web')) score += 5;
      continue;
    }
    if (ci.includes(token)) {
      score = Math.max(score, token.length + 20);
      matchedTokens += 1;
      if (token.length >= 6 && target.includes(token)) namedComponentMatch = true;
    } else if (cd.includes(token)) {
      score = Math.max(score, token.length + 10);
      matchedTokens += 1;
    }
  }
  // Multiple matching component tokens are stronger evidence than a single
  // generic token such as "portal". This prevents Docker/Web variants from
  // outranking an API pipeline that matches Sales + Portal.
  score += matchedTokens * 8;
  // A named component in a MergeCode branch is stronger evidence than a
  // broad type hint (for example, "API" in a PR title). Keep the candidate
  // tied to BuzzPosPilot instead of an unrelated API pipeline mentioning
  // "Transfer".
  if (namedComponentMatch) score += 200;
  if (ci.includes('stg')) score += 3;
  if (ci.includes('docker')) score += 2;
  if (countryCode && pipelineCountry.code === countryCode) score += 100;
  return score;
}

function findStagingMappingsByBranchComponent(pr) {
  const target = normalizeForCandidate(pr && pr.targetRefName);
  if (!target) return [];
  // Use tokens present in the target branch only. PR titles and source
  // branches often contain feature words that happen to match another
  // pipeline (for example, "Transfer" matching PointTransfer).
  const tokens = [...new Set(candidateParts(pr && pr.targetRefName)
    .map(normalizeForCandidate)
    .filter(token => token.length >= 6 && !GENERIC_COMPONENT_TOKENS.has(token)))];
  const matches = (Array.isArray(STG_CI_CD_MAP) ? STG_CI_CD_MAP : [])
    .flatMap(item => tokens
      .filter(token => normalizeForCandidate(item && item.ciName).includes(token) ||
        normalizeForCandidate(item && item.cdName).includes(token))
      .map(token => ({ item, token })))
    .filter(item => {
      const country = getPartnerCountry(pr).code;
      return (!country || getPipelineCountry(item.item).code === country) &&
        mappingMatchesOverseas(item.item, pr);
    })
    .sort((a, b) => b.token.length - a.token.length);
  if (!matches.length) return [];
  const strongest = matches.filter(match => match.token.length === matches[0].token.length);
  const distinctPipelines = new Map(strongest.map(match => [
    String(match.item.ciId || match.item.ciName) + '|' + String(match.item.cdId || match.item.cdName),
    match.item
  ]));
  // If the strongest branch component maps to multiple CI/CD pairs, avoid
  // silently selecting one. The caller can show all matching definitions.
  return [...distinctPipelines.values()];
}

function findStagingMappingByBranchComponent(pr) {
  const matches = findStagingMappingsByBranchComponent(pr);
  return matches.length === 1 ? matches[0] : null;
}

function findPossibleStagingPipelineMapping(pr) {
  const branchComponentMappings = findStagingMappingsByBranchComponent(pr);
  if (branchComponentMappings.length) return branchComponentMappings.length === 1 ? branchComponentMappings[0] : null;
  const tokens = buildCandidateTokens(pr);
  const country = getPartnerCountry(pr);
  if (!tokens.length) return null;
  const candidates = (Array.isArray(STG_CI_CD_MAP) ? STG_CI_CD_MAP : [])
    .map(item => ({ item, score: scoreStagingCandidate(item, tokens, country.code, pr && pr.targetRefName) }))
    .filter(result => result.score > 0)
    .sort((a, b) => b.score - a.score ||
      Number(mappingMatchesOverseas(b.item, pr)) - Number(mappingMatchesOverseas(a.item, pr)));
  if (!candidates.length) return null;
  return candidates[0].item;
}

function isMergePr(pr) {
  const source = normalize(pr && pr.sourceRefName);
  const target = normalize(pr && pr.targetRefName);
  return source.startsWith('merge/') ||
    source.includes('mergecode') ||
    target.includes('mergecode');
}

module.exports = {
  PARTNER_COUNTRIES,
  MERGE_PIPELINE_RULES,
  findMergePipelineRule,
  findStagingPipelineMappingByCi,
  findStagingMappingByBranchComponent,
  findStagingMappingsByBranchComponent,
  findPossibleStagingPipelineMapping,
  buildCandidateTokens,
  countryCodeFromText,
  getPartnerCountry,
  getPipelineCountry,
  isMergePr
};
