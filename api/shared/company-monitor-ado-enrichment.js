const ado = require('./ado-client');
const cdPipelineMap = require('./cd-pipeline-map.json');

function cdMapping(item) {
  const keys = [item.project, item.projectName, item.pipelineName].map(value => String(value || '').trim().toLowerCase()).filter(Boolean);
  return keys.map(key => cdPipelineMap[key]).find(Boolean) || null;
}

function cdResult(value) {
  const result = String(value || '').toLowerCase();
  if (['succeeded', 'success'].includes(result)) return 'succeeded';
  if (['failed', 'canceled', 'cancelled', 'partiallysucceeded'].includes(result)) return 'failed';
  if (['notstarted', 'queued', 'inprogress'].includes(result)) return 'inProgress';
  return result || 'unknown';
}

async function enrich(items, options = {}) {
  const ids = [...new Set(items.map(item => item.azureBuildId || String(item.id || '').replace(/_[MP]$/, '')).filter(id => /^\d+$/.test(id)))].slice(0, options.maxBuilds || 120);
  const details = new Map();
  let cursor = 0;
  const worker = async () => {
    while (cursor < ids.length) {
      const id = ids[cursor++];
      try {
        const response = await ado.getBuildById(id);
        if (response.ok && response.body) details.set(id, response.body);
      } catch (_) { /* Monitor data remains usable without enrichment. */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(5, ids.length) }, worker));
  return Promise.all(items.map(async item => {
    const detail = details.get(item.azureBuildId || String(item.id || '').replace(/_[MP]$/, ''));
    const buildId = item.azureBuildId || String(item.id || '').replace(/_[MP]$/, '');
    const hook = options.lineageByBuildId && options.lineageByBuildId[buildId];
    if (!detail && !hook) return item;
    const sourceVersion = String(item.commitId || hook?.sourceVersion || detail?.sourceVersion || '').trim();
    const mapping = cdMapping(item);
    let cd = null;
    if (mapping && sourceVersion) {
      try { cd = await ado.findBuildByDefinitionAndSourceVersion(mapping.pipelineId, sourceVersion, { top: 100 }); } catch (_) { /* CI data remains usable if CD lookup is unavailable. */ }
    }
    const ciResult = String(detail?.result || hook?.result || item.status || '').toLowerCase();
    const cdState = cd ? cdResult(cd.result || cd.status) : '';
    const deploymentStatus = cdState === 'failed' ? 'deploy fail' : cdState === 'succeeded' ? 'complete' : '';
    return { ...item,
      repository: item.repository || hook?.repositoryName || detail?.repository?.name || '',
      repositoryId: item.repositoryId || hook?.repositoryId || detail?.repository?.id || '',
      commitId: item.commitId || String(hook?.sourceVersion || detail?.sourceVersion || '').trim().toLowerCase(),
      sourceBranch: item.sourceBranch || hook?.sourceBranch || detail?.sourceBranch || '',
      lineageSource: item.commitId ? (item.lineageSource || 'monitor') : hook?.sourceVersion ? 'service-hook' : detail?.sourceVersion ? 'azure-devops-api' : '',
      adoResult: ciResult,
      ciResult,
      cdPipelineId: mapping?.pipelineId || '',
      cdPipelineName: mapping?.pipelineName || '',
      cdBuildId: cd?.id || '',
      cdBuildNumber: cd?.buildNumber || '',
      cdResult: cdState || 'not_found',
      cdStatus: cd?.status || '',
      cdUrl: cd?._links?.web?.href || cd?.url || '',
      deploymentStatus,
      status: deploymentStatus || item.status,
      adoBuildUrl: detail?._links?.web?.href || detail?.url || hook?.url || ''
    };
  }));
}
module.exports = { enrich, cdResult };
