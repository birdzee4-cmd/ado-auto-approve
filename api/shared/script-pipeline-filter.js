'use strict';

// Script/ScriptS deployment pipelines are intentionally excluded from automatic
// Teams failure alerts while their events remain available for monitoring.
function isScriptPipeline(...values) {
  return values.some(value => /(^|[^a-z0-9])scripts?(?=$|[^a-z0-9])/i.test(String(value || '')));
}

module.exports = { isScriptPipeline };
