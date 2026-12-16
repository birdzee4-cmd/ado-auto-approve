const archive = require('./company-monitor-archive');
const eventStore = require('./ado-deployment-event-store');
const { trackDay, eventKey } = require('./company-monitor-tracking');
const { enrich } = require('./company-monitor-ado-enrichment');
const overridesStore = require('./company-monitor-overrides');

async function loadDay(day, context) {
  const result = await archive.store().read(day);
  const events = await archive.store().readEvents(day);
  const merged = new Map(events.map(item => [eventKey(item), item]));
  for (const item of result.items) {
    if (!merged.has(eventKey(item))) merged.set(eventKey(item), { ...item, observedAt: item.lastChangedObservedAt });
  }
  const monitorItems = [...merged.values()];
  let lineageByBuildId = {};
  try {
    lineageByBuildId = await eventStore.findBuildLineage(monitorItems.map(item => item.azureBuildId || item.id), day);
  } catch (error) {
    context?.log?.warn('Service Hook lineage enrichment unavailable:', error.message);
  }
  const items = await enrich(monitorItems, { lineageByBuildId });
  const overrides = await overridesStore.read(day);
  const tracking = trackDay(items, day, new Date(), overrides);
  return { fetchedAt: result.archive.savedAt, source: 'Company Monitor Archive', ...result, items, tracking };
}

module.exports = { loadDay };
