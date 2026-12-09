import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const NER_CENTER = [25.6, 91.8];
const NER_DEFAULT_ZOOM = 6.5;
const NER_BOUNDS = [[21.5, 86.0], [30.0, 97.5]];
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const riskColor = (r) => (r >= 0.6 ? '#dc2626' : r >= 0.3 ? '#d97706' : '#059669');

/**
 * graph: {nodes, edges}; weather: {nodes}; routes: [{coords, color, dashed, origin, destination}]
 * hazardEdges: [{edgeId, severity}]; vehicles: [{lat, lng, label}]; emergencies: [{lat, lng, type, reportedBy, message}]
 */
export default function MapView({
  graph,
  weather,
  routes = [],
  hazardEdges = [],
  vehicles = [],
  emergencies = [],
  height = 380,
  fitKey = '',
}) {
  const el = useRef(null), map = useRef(null), layer = useRef(null);

  useEffect(() => {
    const instance = L.map(el.current, {
      zoomControl: true,
      zoomAnimation: true,
      fadeAnimation: true,
      markerZoomAnimation: true,
      minZoom: 5,
      maxZoom: 13,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 120,
      wheelDebounceTime: 60,
      maxBounds: NER_BOUNDS,
      maxBoundsViscosity: 0.8,
    }).setView(NER_CENTER, NER_DEFAULT_ZOOM);
    map.current = instance;
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      minZoom: 5,
      maxZoom: 14,
      attribution: '© OpenStreetMap contributors',
    }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);

    const resize = setTimeout(() => { if (map.current === instance) instance.invalidateSize({ pan: false }); }, 200);
    const ro = typeof ResizeObserver !== 'undefined' && el.current ? new ResizeObserver(() => { if (map.current === instance) instance.invalidateSize({ pan: false }); }) : null;
    if (ro && el.current) ro.observe(el.current);
    return () => { clearTimeout(resize); ro?.disconnect(); instance.stop(); instance.remove(); map.current = null; layer.current = null; };
  }, []);

  useEffect(() => {
    if (!graph || !layer.current) return;
    const g = layer.current;
    g.clearLayers();
    const hz = {};
    hazardEdges.forEach((h) => {
      if (!hz[h.edgeId] || (h.severity || 0) > (hz[h.edgeId].severity || 0)) hz[h.edgeId] = h;
    });

    // Road segments
    graph.edges.forEach((e) => {
      const a = graph.nodes[e.a], b = graph.nodes[e.b];
      const h = hz[e.id];
      const sev = h?.severity;
      const poly = L.polyline([[a.lat, a.lng], [b.lat, b.lng]], sev
        ? { color: '#dc2626', weight: 4.5, dashArray: '7 9', opacity: 0.95 }
        : { color: '#94a3b8', weight: 2.2, opacity: 0.65 }
      );
      poly.bindTooltip(
        sev ? `⚠ <b>${escapeHTML(h.type || 'Hazard')}</b> (Severity ${sev}/5)<br/>${a.name} – ${b.name} (${e.km} km)<br/><small>${escapeHTML(h.note || 'Delays/Blockade')}</small>`
          : `<b>${a.name} – ${b.name}</b><br/>${e.km} km · Terrain exposure: ${Math.round(e.terrain * 100)}%`,
        { sticky: true }
      );
      poly.addTo(g);
    });

    // Active Routes
    routes.forEach((r) => {
      L.polyline(r.coords, {
        color: r.color || '#0f766e',
        weight: 5,
        opacity: 0.88,
        dashArray: r.dashed ? '3 9' : null,
      }).addTo(g);

      // Start & Finish Pin Markers for planned routes (skip recorded GPS trails)
      if (!r.dashed && r.coords.length >= 2) {
        const start = r.coords[0];
        const end = r.coords[r.coords.length - 1];
        const label = r.label ? ` (${escapeHTML(r.label)})` : '';
        L.circleMarker(start, {
          radius: 8,
          color: '#ffffff',
          weight: 2.5,
          fillColor: '#059669',
          fillOpacity: 1,
        }).bindTooltip(`📍 Route Start${label}`).addTo(g);

        L.circleMarker(end, {
          radius: 8,
          color: '#ffffff',
          weight: 2.5,
          fillColor: '#7c3aed',
          fillOpacity: 1,
        }).bindTooltip(`🏁 Route Destination${label}`).addTo(g);
      }
    });

    // City Nodes & Weather Info
    Object.entries(graph.nodes).forEach(([id, n]) => {
      const w = weather?.nodes?.[id];
      const risk = w?.risk || 0;
      const marker = L.circleMarker([n.lat, n.lng], {
        radius: 7.5,
        color: '#ffffff',
        weight: 2.5,
        fillColor: riskColor(risk),
        fillOpacity: 1,
      });

      const popupContent = `
        <div style="font-family: inherit; font-size: 13px; min-width: 150px;">
          <b style="font-size: 14px; color: #0f2733;">${n.name}</b> (${id})<br/>
          <span style="color: #64748b;">Weather Risk:</span> <b>${Math.round(risk * 100)}%</b><br/>
          ${w ? `
            Rainfall: <b>${w.precipitation} mm/h</b><br/>
            Wind: <b>${Math.round(w.wind || 0)} km/h</b><br/>
            Temp: <b>${w.temp != null ? `${w.temp}°C` : 'N/A'}</b><br/>
            ${w.simulated ? '<span style="color: #d97706; font-size: 11px;">(Simulated Weather)</span>' : ''}
          ` : '<span style="color: #94a3b8;">Weather syncing...</span>'}
        </div>
      `;
      marker.bindPopup(popupContent);
      marker.bindTooltip(`<b>${n.name}</b>${w ? ` · ${w.precipitation} mm/h rain` : ''}`).addTo(g);
    });

    // Vehicle live locations
    vehicles.forEach((v) => {
      L.marker([v.lat, v.lng], {
        icon: L.divIcon({ className: 'truck-icon', html: '🚚', iconSize: [28, 28] }),
      }).bindTooltip(`<b>${escapeHTML(v.label)}</b><br/><small>Live Vehicle</small>`, { permanent: false }).addTo(g);
    });

    // Emergency SOS alerts
    emergencies.forEach((emg) => {
      if (emg.lat != null && emg.lng != null) {
        L.marker([emg.lat, emg.lng], {
          icon: L.divIcon({
            className: 'sos-beacon-marker',
            html: '<div class="sos-beacon" title="Emergency Alert"></div>',
            iconSize: [22, 22],
          }),
        }).bindPopup(`
          <div style="color: #dc2626; font-weight: 700;">🚨 EMERGENCY ALERT</div>
          <div><b>${escapeHTML((emg.type || 'Breakdown').toUpperCase())}</b></div>
          <div>${escapeHTML(emg.message || 'Help requested')}</div>
          <div><small>Driver: ${escapeHTML(emg.reportedBy)} ${emg.phone ? `(${escapeHTML(emg.phone)})` : ''}</small></div>
        `).addTo(g);
      }
    });

  }, [graph, weather, routes, hazardEdges, vehicles, emergencies]);

  useEffect(() => {
    if (!map.current) return;
    const pts = routes.flatMap((r) => r.coords);
    const id = requestAnimationFrame(() => {
      if (!map.current) return;
      if (pts.length > 1) {
        map.current.fitBounds(pts, { padding: [40, 40], maxZoom: 10, animate: true, duration: 0.55 });
      } else {
        map.current.setView(NER_CENTER, NER_DEFAULT_ZOOM, { animate: true, duration: 0.55 });
      }
    });
    return () => cancelAnimationFrame(id);
  }, [fitKey]); // eslint-disable-line

  return <><div ref={el} className="map" style={{ height }} /><div className="map-legend"><span>🟢 Start</span><span>🟣 Destination</span><span>━ Planned route</span><span>┄ Recorded journey</span><span>🚚 Truck</span><span>🔴 Reported hazard</span></div><small>Regional corridor overview · approximate connections, not turn-by-turn navigation.</small></>;
}
