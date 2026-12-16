import {
  safeFetchJson, escapeHtml, showBox, setButtonLoading,
  bind, formatDateTime, initPage
} from './core.js';

// ===== Merge PR CI/CD Lookup =====
async function checkMergeLookup() {
  const input = document.getElementById('mergePrId');
  const mergeCodeInput = document.getElementById('mergeCode');
  const details = document.getElementById('mergeLookupDetails');
  if (!input || !details) return;

  const prId = (input.value || '').match(/\d+/);
  const mergeCode = (mergeCodeInput && mergeCodeInput.value || '').trim();
  if (!prId && !mergeCode) {
    showBox('mergeResult', 'กรุณากรอก PR ID หรือ MergeCode target branch', 'error');
    details.hidden = true;
    return;
  }

  setButtonLoading('btnMergeLookup', true, 'Checking...');
  showBox('mergeResult', '<span>⏳ Checking Azure DevOps...</span>', 'info');
  details.hidden = true;

  try {
    const params = mergeCode
      ? 'mergeCode=' + encodeURIComponent(mergeCode)
      : 'prId=' + encodeURIComponent(prId[0]);
    const r = await safeFetchJson('/api/merge-lookup?' + params);
    if (r.parseError) {
      showBox('mergeResult', 'Backend response is not JSON (HTTP ' + r.status + ')', 'error');
      return;
    }
    if (!r.ok || !r.data || !r.data.ok) {
      const d = r.data || {};
      if ((r.status === 401 || r.status === 428) && d.connectUrl) {
        showBox('mergeResult',
          '<strong>' + escapeHtml(d.error || 'Azure DevOps connection required') + '</strong>' +
          '<br><small>กรุณา Connect Azure DevOps แล้วลองค้นหาอีกครั้ง</small>' +
          '<div class="merge-actions"><a class="primary-button merge-small-link" href="' +
            escapeHtml(d.connectUrl) + '">Connect Azure DevOps</a></div>',
          'error');
        return;
      }
      showBox('mergeResult', escapeHtml(d.error || 'Lookup failed'), 'error');
      return;
    }

    if (r.data.mode === 'ci-search') {
      renderCiSearchResults(r.data);
      return;
    }

    renderMergeLookup(r.data);
    if (r.data.ciSearch && Array.isArray(r.data.ciSearch.results) && r.data.ciSearch.results.length) {
      renderCiSearchResults(r.data.ciSearch, true);
    }
  } catch (err) {
    showBox('mergeResult', escapeHtml(err.message || 'Lookup failed'), 'error');
  } finally {
    setButtonLoading('btnMergeLookup', false);
  }
}

function renderCiSearchResults(data, append) {
  const details = document.getElementById('mergeLookupDetails');
  if (!append) showBox('mergeResult', '<strong>พบ CI จากการค้นหาในทุก repository</strong><br><small>ค้นหา: ' + escapeHtml(data.query || '-') + ' · ' + escapeHtml((data.results || []).length) + ' รายการ</small>', 'success');
  details.hidden = false;
  const rows = (data.results || []).map(item => '<tr><td>' + escapeHtml(item.repository || '-') + '</td><td>' + escapeHtml(item.name || '-') + '</td><td>' + escapeHtml(item.buildNumber || item.id || '-') + '</td><td><code>' + escapeHtml(item.branch || '-') + '</code></td><td>' + escapeHtml(item.sourceVersion || '-') + '</td><td>' + (item.url ? '<a href="' + escapeHtml(item.url) + '" target="_blank" rel="noopener">Open Build</a>' : '-') + '</td></tr>').join('');
  const html = '<div class="merge-card merge-card-full merge-ok"><div class="merge-card-label">CI Search Across Repositories</div><h3>ผลลัพธ์จากชื่อ branch / build / pipeline</h3><div class="merge-table-wrap"><table class="merge-evidence-table"><thead><tr><th>Repository</th><th>Pipeline</th><th>Build</th><th>Branch</th><th>Commit</th><th>Link</th></tr></thead><tbody>' + (rows || '<tr><td colspan="6">ไม่พบข้อมูล</td></tr>') + '</tbody></table></div></div>';
  details.innerHTML = append ? details.innerHTML + html : html;
}

function renderMergeLookup(data) {
  const details = document.getElementById('mergeLookupDetails');
  if (!details) return;
  const pr = data.pr || {};
  const country = pr.country || {};
  const countryLabel = country.code
    ? country.code + ' — ' + (country.name || country.code)
    : 'Not detected';
  const recommended = data.recommended || {};
  const possible = data.possible || {};
  const recommendation = recommended.ciName ? recommended : possible;
  const hasPossible = !recommended.ciName && !!possible.ciName;
  const componentCandidates = Array.isArray(data.componentCandidates) ? data.componentCandidates : [];
  const hasAmbiguousMapping = !!(data.mapping && data.mapping.ambiguous && componentCandidates.length > 1);
  const detected = data.detected && data.detected.ci || null;
  const historical = data.historical || {};
  const lookupErrors = Array.isArray(data.lookupErrors) ? data.lookupErrors : [];
  const result = data.result || {};
  const statusClass = {
    matched: 'merge-ok',
    historical: 'merge-ok',
    'country-mismatch': 'merge-warn',
    ambiguous: 'merge-warn',
    mismatch: 'merge-warn',
    'mapped-only': 'merge-info',
    'detected-only': 'merge-info',
    possible: 'merge-warn',
    unavailable: 'merge-warn',
    'not-found': 'merge-warn'
  }[result.status] || 'merge-info';

  const recommendationTitle = hasPossible
    ? 'Candidate only — verify before use'
    : hasAmbiguousMapping
    ? 'Multiple component mappings need review'
    : recommended.source === 'historical-builds'
    ? 'Verified from historical builds'
    : data.mapping && data.mapping.label || 'No mapping rule';

  showBox('mergeResult',
    '<strong>' + escapeHtml(result.message || 'Lookup completed') + '</strong>' +
    '<br><small>PR #' + escapeHtml(pr.id || '-') + ' | ' + escapeHtml(pr.repository || '-') + ' | Partner Country: ' + escapeHtml(countryLabel) + '</small>',
    result.status === 'mismatch' || result.status === 'country-mismatch' || result.status === 'not-found' ? 'warning' : 'success');

  const prLink = pr.url
    ? '<a href="' + escapeHtml(pr.url) + '" target="_blank" rel="noopener" class="secondary-button merge-small-link">Open PR</a>'
    : '';
  const ciLink = detected && detected.url
    ? '<a href="' + escapeHtml(detected.url) + '" target="_blank" rel="noopener" class="secondary-button merge-small-link">Open Build</a>'
    : '';

  details.hidden = false;
  details.innerHTML =
    '<div class="merge-result-grid">' +
      '<div class="merge-card merge-card-wide">' +
        '<div class="merge-card-label">Pull Request</div>' +
        '<h2>#' + escapeHtml(pr.id || '-') + ' ' + escapeHtml(pr.title || '-') + '</h2>' +
        '<div class="merge-meta-grid">' +
          '<div><span>Repo</span><strong>' + escapeHtml(pr.repository || '-') + '</strong></div>' +
          '<div><span>By</span><strong>' + escapeHtml(pr.createdBy || '-') + '</strong></div>' +
          '<div><span>Status</span><strong>' + escapeHtml(pr.status || '-') + '</strong></div>' +
          '<div><span>Created</span><strong>' + escapeHtml(formatDateTime(pr.creationDate)) + '</strong></div>' +
          '<div><span>Partner Country</span><strong>' + escapeHtml(countryLabel) + '</strong></div>' +
        '</div>' +
        '<div class="merge-branch-stack">' +
          '<div><span>From</span><code>' + escapeHtml(pr.sourceBranch || '-') + '</code></div>' +
          '<div><span>Into</span><code>' + escapeHtml(pr.targetBranch || '-') + '</code></div>' +
        '</div>' +
        '<div class="merge-actions">' + prLink + '</div>' +
      '</div>' +
      '<div class="merge-card ' + statusClass + '">' +
        '<div class="merge-card-label">' + escapeHtml(hasPossible || hasAmbiguousMapping ? 'Possible CI/CD' : 'Recommended CI/CD') + '</div>' +
        '<h3>' + escapeHtml(recommendationTitle) + '</h3>' +
        (hasPossible ? '<div class="merge-warning-note"><strong>⚠ Not a confirmed mapping</strong><span>This is only a suggestion from component names in the PR branches. Please verify CI/CD in Azure DevOps before using it.</span></div>' : '') +
        (hasAmbiguousMapping ? '<div class="merge-warning-note"><strong>⚠ Multiple mappings match this component</strong><span>Select the CI/CD that belongs to this PR after checking Azure DevOps:</span><ul>' + componentCandidates.map(item => '<li>' + escapeHtml(item.ciName || '-') + ' → ' + escapeHtml(item.cdName || '-') + ' (CI ' + escapeHtml(item.ciId || '-') + ', CD ' + escapeHtml(item.cdId || '-') + ')</li>').join('') + '</ul></div>' : '') +
        (recommended.source === 'historical-builds' ? '<div class="merge-evidence-note"><strong>✓ Historical evidence found</strong><span>This CI/CD was used by previous builds for the same branch component.</span></div>' : '') +
        (recommended.source === 'branch-component-map' ? '<div class="merge-evidence-note"><strong>✓ Component mapping matched</strong><span>The component in the PR target branch matches the configured CI/CD mapping. A current build run is shown separately.</span></div>' : '') +
        '<dl class="merge-definition-list">' +
          '<dt>CI</dt><dd>' + escapeHtml(recommendation.ciName || '-') + '</dd>' +
          '<dt>CD</dt><dd>' + escapeHtml(recommendation.cdName || '-') + '</dd>' +
          '<dt>CI ID</dt><dd>' + escapeHtml(recommendation.ciId || '-') + '</dd>' +
          '<dt>CD ID</dt><dd>' + escapeHtml(recommendation.cdId || '-') + '</dd>' +
          '<dt>Source</dt><dd>' + escapeHtml(recommendation.source || '-') + '</dd>' +
          '<dt>Environment</dt><dd>' + escapeHtml(recommendation.environment || data.mapping && data.mapping.environment || '-') + '</dd>' +
          '<dt>Partner Country</dt><dd>' + escapeHtml(countryLabel) + '</dd>' +
          '<dt>Confidence</dt><dd>' + escapeHtml(recommendation.confidence || data.mapping && data.mapping.confidence || '-') + '</dd>' +
          (hasPossible ? '<dt>Reason</dt><dd>' + escapeHtml(possible.note || '-') + '</dd>' : '') +
        '</dl>' +
      '</div>' +
      '<div class="merge-card ' + statusClass + '">' +
        '<div class="merge-card-label">Current PR Build</div>' +
        '<h3>' + escapeHtml(detected && detected.name || 'No build run detected') + '</h3>' +
        '<dl class="merge-definition-list">' +
          '<dt>Run</dt><dd>' + escapeHtml(detected && detected.id || '-') + '</dd>' +
          '<dt>Status</dt><dd>' + escapeHtml(formatBuildRunState(detected)) + '</dd>' +
          '<dt>Branch</dt><dd>' + escapeHtml(detected && detected.branch || '-') + '</dd>' +
          '<dt>Pipeline Country</dt><dd>' + escapeHtml(data.detected && data.detected.country && data.detected.country.code
            ? data.detected.country.code + ' — ' + data.detected.country.name
            : '-') + '</dd>' +
          '<dt>Finished</dt><dd>' + escapeHtml(formatDateTime(detected && detected.finishTime)) + '</dd>' +
        '</dl>' +
        '<div class="merge-actions">' + ciLink + '</div>' +
      '</div>' +
      renderEvidence(data.evidence, pr, detected) +
      renderHistoricalEvidence(historical) +
      renderLookupErrors(lookupErrors) +
    '</div>';
}

function renderEvidence(evidence, pr, detected) {
  const item = evidence || {};
  const target = item.targetBranch || {};
  const source = item.sourceBranch || {};
  const state = value => value ? '<span class="evidence-state evidence-found">Found</span>' : '<span class="evidence-state evidence-missing">Not found</span>';
  return '<div class="merge-card merge-card-full merge-info"><div class="merge-card-label">Evidence used</div><h3>Build evidence and target branch component mapping are checked separately</h3><div class="merge-evidence-summary">' +
    '<div><span>Target branch</span><code>' + escapeHtml(target.branch || pr.targetBranch || '-') + '</code>' + state(target.buildFound) + '<small>' + escapeHtml(target.buildCount || 0) + ' build(s)' + (target.expectedCommit ? ' · commit ' + escapeHtml(target.expectedCommit) + (target.commitMatched ? ' matched' : '') : '') + '</small></div>' +
    '<div><span>Source branch</span><code>' + escapeHtml(source.branch || pr.sourceBranch || '-') + '</code>' + state(source.buildFound) + '<small>' + escapeHtml(source.buildCount || 0) + ' build(s)</small></div>' +
    '<div><span>PR status build</span>' + state(item.prStatus && item.prStatus.buildFound) + '<small>' + escapeHtml((item.prStatus && item.prStatus.buildIds || []).join(', ') || '-') + '</small></div>' +
    '<div><span>Selected evidence</span><strong>' + escapeHtml(item.selected || 'none') + '</strong></div></div>' +
    (detected && detected.sourceVersion ? '<p class="merge-card-note">Commit: <code>' + escapeHtml(detected.sourceVersion) + '</code></p>' : '') + '</div>';
}

function renderHistoricalEvidence(historical) {
  const evidence = historical && Array.isArray(historical.evidence) ? historical.evidence : [];
  if (!evidence.length) return '';
  const rows = evidence.map(item => {
    const build = item.build || {};
    const pr = item.pr || null;
    const buildLink = build.url
      ? '<a href="' + escapeHtml(build.url) + '" target="_blank" rel="noopener">Build #' + escapeHtml(build.id || '-') + '</a>'
      : 'Build #' + escapeHtml(build.id || '-');
    const prLink = pr && pr.url
      ? '<a href="' + escapeHtml(pr.url) + '" target="_blank" rel="noopener">PR #' + escapeHtml(pr.id || '-') + '</a>'
      : pr ? 'PR #' + escapeHtml(pr.id || '-') : 'PR not linked';
    return '<tr>' +
      '<td>' + prLink + '</td>' +
      '<td>' + buildLink + '</td>' +
      '<td>' + escapeHtml(build.name || '-') + '</td>' +
      '<td>' + escapeHtml(formatBuildRunState(build)) + '</td>' +
      '<td>' + escapeHtml(formatDateTime(build.finishTime || build.queueTime)) + '</td>' +
    '</tr>';
  }).join('');
  return '<div class="merge-card merge-card-full merge-ok">' +
    '<div class="merge-card-label">Historical Evidence</div>' +
    '<h3>Verified from ' + escapeHtml(historical.count || evidence.length) + ' previous build run(s) · Confidence ' + escapeHtml(historical.confidence || '-') + '</h3>' +
    '<div class="merge-table-wrap"><table class="merge-evidence-table">' +
      '<thead><tr><th>PR</th><th>Build</th><th>Pipeline</th><th>Status</th><th>Finished</th></tr></thead>' +
      '<tbody>' + rows + '</tbody>' +
    '</table></div>' +
  '</div>';
}

function renderLookupErrors(errors) {
  if (!errors.length) return '';
  const items = errors.map(item =>
    '<li><strong>' + escapeHtml(item.source || 'Azure DevOps') + '</strong>: ' +
    escapeHtml(item.message || 'Lookup failed') +
    (item.status ? ' (HTTP ' + escapeHtml(item.status) + ')' : '') + '</li>'
  ).join('');
  return '<div class="merge-card merge-card-full merge-warn">' +
    '<div class="merge-card-label">Lookup Warnings</div>' +
    '<h3>Some Azure DevOps data could not be read</h3>' +
    '<ul class="merge-error-list">' + items + '</ul>' +
  '</div>';
}

function formatBuildRunState(build) {
  if (!build) return '-';
  const result = build.result ? String(build.result) : '';
  const status = build.status ? String(build.status) : '';
  if (result) return status ? status + ' / ' + result : result;
  return status || '-';
}

// Page initialization
(async function init() {
  await initPage();
  bind('btnMergeLookup', checkMergeLookup);
  const input = document.getElementById('mergePrId');
  if (input) {
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') checkMergeLookup();
    });
  }
  const mergeCode = document.getElementById('mergeCode');
  if (mergeCode) {
    mergeCode.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') checkMergeLookup();
    });
  }
})();
