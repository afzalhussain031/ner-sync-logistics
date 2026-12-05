import { NODES, edgeId } from './graph.js';

const active = s => ['assigned', 'in_transit'].includes(s.status);
const name = id => NODES[id]?.name || id;
const pathOf = s => s.route?.path || [];
const edgesOf = s => s.route?.edgeIds || pathOf(s).slice(1).map((id, i) => edgeId(pathOf(s)[i], id));
const duration = minutes => `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
const status = s => String(s.status).replaceAll('_', ' ');
const road = h => h.edgeId.split('-').map(name).join(' – ');
const hazardLine = h => `${road(h)}: ${h.type}, severity ${h.severity}/5${h.severity >= 4 ? ' (road blocked)' : ''}`;
const intents = new Set(['summary', 'safety', 'emergency', 'affected', 'weather', 'hazard', 'eta', 'confidence', 'route', 'location', 'status']);

// Only structured conversation state is accepted. Shipment access is rechecked on every turn.
export function answerBuiltIn({ question, user, shipments, hazards, emergencies = [], weather, conversation = {} }) {
  const t = question.toLowerCase();
  const refs = [...new Set((question.match(/\bner\s*[-–]?\s*\d+\b|\b(?:shipment|consignment)\s*#?\s*\d+\b/gi) || []).map(r => 'NER-' + r.match(/\d+/)[0]))];
  const followup = /\b(it|its|that|this|same|those|these|they|their)\b|^\s*(and|what about|how about)\b/.test(t);
  const selectedRef = refs[0] || (followup ? conversation.shipmentRef : null);
  const selected = selectedRef ? shipments.find(s => s.ref.toUpperCase() === String(selectedRef).toUpperCase()) : null;
  const result = (answer, intent = null) => ({ answer, context: { shipmentRef: selected?.ref || null, intent } });
  if (refs.length > 1) return result('Please ask about one shipment reference at a time, for example “Status of NER-1001”.');
  if (selectedRef && !selected) return result(`I could not find ${selectedRef} among the shipments you are allowed to view. Check the reference or ask “Show shipment status”.`);
  if (followup && !selected && /\b(it|its|that shipment|this shipment|same shipment)\b/.test(t)) return result('Which shipment do you mean? Include its reference, for example “Route of NER-1001”.');

  let intent;
  if (/\b(summarize|summary|overview|freight flow)\b/.test(t)) intent = 'summary';
  else if (/\b(what should|what do|advice|precautions|caught|stay safe)\b/.test(t) && /rain|storm|weather/.test(t)) intent = 'safety';
  else if (/\b(emergenc(?:y|ies)|sos|breakdown|medical|trapped|distress)\b/.test(t)) intent = 'emergency';
  else if (/\b(shipments?|consignments?|goods|cargo)\b/.test(t) && /\b(delayed|late|blocked|affected)\b/.test(t)) intent = 'affected';
  else if (/\b(weather|rain|rainfall|storm|flood|flooding|precipitation|forecast)\b/.test(t)) intent = 'weather';
  else if (/\b(hazards?|landslides?|block(?:ed|age)?|closed|closures?)\b/.test(t) || /\b(roads?|highways?|corridors?)\b/.test(t) && !/\b(route|path)\b/.test(t)) intent = 'hazard';
  else if (/\b(eta|duration|arriv(?:e|al)|when|how long|time|delay)\b/.test(t)) intent = 'eta';
  else if (/\b(confidence|score|reliable|reliability)\b/.test(t)) intent = 'confidence';
  else if (/\b(where|location|position|tracking)\b|last seen/.test(t)) intent = 'location';
  else if (/\b(route|routing|path|waypoints?|distance)\b/.test(t)) intent = 'route';
  else if (/\b(shipments?|consignments?|goods|cargo|status)\b/.test(t) || selected) intent = 'status';
  else if (followup && intents.has(conversation.intent)) intent = conversation.intent;
  if (!intent) return result('I can show shipment status, routes, estimated durations, route scores, reported hazards, weather and SOS alerts. Try “Status of NER-1001”, then “What is its duration?” I provide information; use the application buttons to change a shipment.');

  let scope = selected ? [selected] : shipments;
  const cities = Object.entries(NODES).filter(([id, n]) => new RegExp(`\\b${n.name.toLowerCase()}\\b|\\b${id.toLowerCase()}\\b`).test(t)).map(([id]) => id);
  const routeScope = Boolean(selected) || /\b(my route|my goods|my shipment|my consignment|affecting my|on our route)\b/.test(t);
  const routed = selected ? [selected] : scope.filter(active);
  const routeEdges = new Set(routed.flatMap(edgesOf));
  let relevantHazards = hazards.filter(h => !h.resolved);
  if (routeScope) relevantHazards = relevantHazards.filter(h => routeEdges.has(h.edgeId));
  if (cities.length) relevantHazards = relevantHazards.filter(h => cities.some(id => h.edgeId.split('-').includes(id)));

  if (intent === 'summary') {
    const counts = scope.reduce((out, s) => { out[status(s)] = (out[status(s)] || 0) + 1; return out; }, {});
    return result(`Visible freight: ${scope.length} shipment(s)${scope.length ? ' — ' + Object.entries(counts).map(([k,v]) => `${v} ${k}`).join(', ') : ''}.\nActive hazards: ${relevantHazards.length}. Active SOS alerts: ${emergencies.filter(e => !e.resolved).length}.\n${relevantHazards.map(hazardLine).join('\n') || 'No active hazards reported; this does not independently verify road conditions.'}`, intent);
  }
  if (intent === 'safety') return result('In heavy rain, reduce speed, increase following distance and avoid flooded sections or unstable slopes. If conditions are unsafe, stop at a safe location and contact dispatch. Report hazards in Road Alerts. An SOS in this app is an internal fleet alert, not a call to external emergency services.\nUse current local instructions and road conditions; this prototype cannot verify that a road is safe.', intent);
  if (intent === 'emergency') {
    const alerts = emergencies.filter(e => !e.resolved && (!selected || e.shipmentId === selected._id));
    return result((alerts.length ? `Active SOS alerts${selected ? ' for ' + selected.ref : ''}:\n` + alerts.map(e => `${e.type}: ${e.message || 'No details provided'} (reported by ${e.reportedBy})`).join('\n') : `No active emergency alerts reported${selected ? ' for ' + selected.ref : ''}.`) + '\nSOS sends an internal fleet dashboard alert. Offline alerts remain on the device until synchronized; external emergency services are not contacted.', intent);
  }
  if (intent === 'affected') {
    const affected = scope.filter(s => active(s) && (s.route?.blocked || hazards.some(h => !h.resolved && edgesOf(s).includes(h.edgeId)) || s.route?.maxRisk > 0.2));
    return result(affected.length ? 'Shipments with reported disruption or elevated risk:\n' + affected.map(s => `${s.ref}: ${s.route?.blocked ? 'BLOCKED — no safe route; hold position' : 'Potential disruption — ' + hazards.filter(h => !h.resolved && edgesOf(s).includes(h.edgeId)).map(hazardLine).join('; ') + (s.route?.maxRisk > 0.2 ? ' elevated weather risk' : '')}`).join('\n') + '\nActual lateness is not measured; there is no promised-arrival comparison.' : 'No active visible shipments are currently marked blocked or exposed to reported hazards/elevated route risk. Actual delays are not measured by this prototype.', intent);
  }
  if (intent === 'hazard') {
    if (routeScope && !routed.length) return result('There is no active shipment route to check. Ask about a specific reference to inspect a saved route.', intent);
    if (/landslide/.test(t)) relevantHazards = relevantHazards.filter(h => /landslide/i.test(h.type));
    if (/\b(closed|blocked|blockage|closures?)\b/.test(t)) relevantHazards = relevantHazards.filter(h => h.severity >= 4);
    else if (/\b(severe|serious)\b/.test(t)) relevantHazards = relevantHazards.filter(h => h.severity >= 3);
    return result((relevantHazards.length ? `Reported hazards${selected ? ' on ' + selected.ref + ' route' : routeScope ? ' on your active routes' : ''}:\n` + relevantHazards.map(hazardLine).join('\n') : 'No matching active hazards reported' + (routeScope ? ' on the selected routes.' : '.')) + '\nSeverity 4–5 roads are excluded by the routing engine. No report is not proof that a road is safe.' + (selected && !active(selected) ? '\nThis is the saved route of a ' + status(selected) + ' shipment.' : ''), intent);
  }
  if (intent === 'weather') {
    if (routeScope && !routed.length) return result('There is no active shipment route to check weather for. Include a shipment reference or city name.', intent);
    const allowedCities = cities.length ? cities : routeScope ? [...new Set(routed.flatMap(pathOf))] : Object.keys(NODES);
    const readings = allowedCities.map(id => ({id, ...weather?.nodes?.[id]})).filter(n => n.name).sort((a,b) => b.risk-a.risk);
    const source = weather?.source || 'unavailable';
    if (!readings.length || /unavailable|none/i.test(source)) return result(`Weather data is unavailable (source: ${source}). I cannot confirm current conditions.`, intent);
    const shown = /highest/.test(t) ? readings.slice(0,5) : readings;
    return result(`Weather source: ${source}${readings.some(n => n.simulated) ? ' · includes simulated readings' : ''}.\n` + shown.map(n => `${n.name}: risk ${Math.round(n.risk*100)}%, precipitation ${n.precipitation} mm${n.simulated ? ' (simulated)' : ''}`).join('\n') + '\nThese are current available readings, not a flood prediction or road-safety guarantee.', intent);
  }

  if (!scope.length) return result('You have no visible shipments yet. Book a shipment or ask your fleet operator to assign one.', intent);
  if (!selected) {
    if (/\b(delivered|completed)\b/.test(t)) scope = scope.filter(s => s.status === 'delivered');
    else if (/\b(cancelled|canceled)\b/.test(t)) scope = scope.filter(s => s.status === 'cancelled');
    else if (/\b(in transit|moving)\b/.test(t)) scope = scope.filter(s => s.status === 'in_transit');
    else if (/\b(pending|assigned)\b/.test(t)) scope = scope.filter(s => t.includes(s.status));
  }
  if (!scope.length) return result('No visible shipments match that status.', intent);
  const lines = scope.map(s => {
    if (intent === 'location') {
      if (s.status === 'delivered') return `${s.ref}: delivered at ${name(s.destination)}. This is its delivery destination, not a live vehicle position.`;
      const p = s.lastLocation;
      if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return `${s.ref}: no recorded GPS position. Planned route: ${pathOf(s).map(name).join(' → ') || 'unavailable'}.`;
      const time = Number.isFinite(p.ts) && !Number.isNaN(new Date(p.ts).getTime()) ? new Date(p.ts).toISOString() : 'timestamp unavailable';
      return `${s.ref}: last recorded GPS ${p.lat.toFixed(4)}, ${p.lng.toFixed(4)} at ${time}. This is the latest uploaded position; unsynced offline points are not yet visible to the server.`;
    }
    if (intent === 'eta') {
      if (s.status === 'delivered') return `${s.ref}: already delivered; no remaining journey.`;
      if (s.status === 'cancelled') return `${s.ref}: cancelled; no active arrival estimate.`;
      if (s.route?.blocked) return `${s.ref}: BLOCKED — no safe route; an arrival estimate is unavailable.`;
      return `${s.ref}: ${s.route?.etaMinutes != null ? 'estimated route duration ' + duration(s.route.etaMinutes) : 'duration unavailable'}${s.status === 'pending' ? ' (awaiting driver assignment)' : s.status === 'assigned' ? ' (trip not started)' : ''}.`;
    }
    if (intent === 'confidence') return `${s.ref}: ${s.route?.blocked ? 'route blocked; the saved score is not an active safety assessment' : s.route?.confidence != null ? 'route score ' + Math.round(s.route.confidence*100) + '%' : 'route score unavailable'}.`;
    if (intent === 'route') return `${s.ref}: ${pathOf(s).length ? pathOf(s).map(name).join(' → ') : 'route unavailable'}${s.route?.km != null ? ' · ' + s.route.km + ' km' : ''}${s.route?.blocked ? ' · BLOCKED — hold position' : ''}${!active(s) ? ' · saved route (' + status(s) + ')' : ''}.`;
    return `${s.ref}: ${status(s).toUpperCase()} · ${name(s.origin)} → ${name(s.destination)} · ${s.cargo}${s.route?.blocked ? ' · ROUTE BLOCKED' : ''}.`;
  });
  const note = intent === 'eta' ? '\nDuration is the latest route calculation, not a live countdown or guaranteed arrival time.' : intent === 'confidence' ? '\nThis is a formula-based condition score, not a measured arrival probability.' : '';
  return result(lines.join('\n') + note, intent);
}
