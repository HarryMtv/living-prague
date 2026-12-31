import type { CityEvent, Entity } from '../../shared/model.ts';
import { distM } from '../../server/src/core/adapter.ts';
import type { Ctx, Rule } from '../../server/src/intel/engine.ts';

const MIN = 60e3,
  H = 3600e3;
const PRG = { lat: 50.0755, lon: 14.4378 };
const LKPR = { lat: 50.1009, lon: 14.2599 };
const T = (t: number) =>
  new Date(t).toLocaleTimeString('en-GB', {
    timeZone: 'Europe/Prague',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
const plural = (n: number, s: string, p = s + 's') => `${n} ${n === 1 ? s : p}`;
const mid = (l: { lat?: number; lon?: number }[]) => ({
  lat: l.reduce((s, e) => s + e.lat!, 0) / l.length,
  lon: l.reduce((s, e) => s + e.lon!, 0) / l.length,
});

function knot<T extends { lat?: number; lon?: number }>(list: T[], r = 700): T[] {
  let best: T[] = [];
  for (const a of list) {
    if (a.lat == null) continue;
    const g = list.filter((b) => b.lat != null && distM(a.lat!, a.lon!, b.lat!, b.lon!) < r);
    if (g.length > best.length) best = g;
  }
  return best;
}

const METRO: Record<string, string> = { L991: 'A', L992: 'B', L993: 'C' };
const ORDINARY =
  /^(A31|A32|A20N|A21N|A19N|B73|B38|B39|B3[79]M|E17|E19|E75|E90|E29|CRJ|BCS|DH8|AT[47]|B75|B76|A33|B77|B78|A35|C17|C20|PC12|SR2|P28|BE|C5|C6|C7|GL|CL|E5|E55|LJ|F2T|F9|FA|H25|G[1-9]|GA|EC|A109|A139|B06|B407|B429|S76|R44|PC24|HDJT|SF50|C25|C68|PA|DA|M20|TBM|C82|BD|E3|L410|Z42|Z43|EV97|TL20|WT9)/;

export const RULES: Rule[] = [
  {
    id: 'storm-transit',
    run(c) {
      const w = c.env('weather');
      if (!w) return;
      const alerts = c.events('weather-alert').filter((e) => e.source === 'chmi-alerts' && (!e.end || e.end > c.now));
      const rough = (w.gustMps ?? 0) > 16 || (w.precipMmH ?? 0) > 4 || (w.snowMmH ?? 0) > 4 || w.wx === 'thunder';
      const pid = c
        .events('transit-alert')
        .filter((e) => e.source === 'pid-alerts' && e.severity >= 1 && c.now - e.t < 8 * H);
      const floods = c.events('flood').filter((e) => !e.end || e.end > c.now);
      const bits = [
        pid.length && plural(pid.length, 'PID service disruption'),
        floods.length && plural(floods.length, 'river flood watch or alert'),
      ].filter(Boolean) as string[];
      if ((rough || alerts.length) && bits.length) {
        c.emit({
          id: 'storm',
          kind: 'weather',
          text: `${alerts[0] ? alerts[0].title.replace(/\.$/, '') : (w.text ?? 'Rough weather')} coincides with ${bits.join(' and ')}.`,
          certainty: 'correlation',
          ...PRG,
          weight: 0.92,
          evidence: [...alerts, ...pid.slice(0, 4), ...floods.slice(0, 3)],
          sources: ['weather-now'],
        });
      }
      if ((w.gustMps ?? 0) > 13.5) {
        const kmh = Math.round(w.gustMps * 3.6);
        const near = c
          .entities('aircraft')
          .filter(
            (a) => Number(a.alt) < 1200 && a.props.onGround !== true && distM(a.lat, a.lon, LKPR.lat, LKPR.lon) < 20000,
          );
        const rw = c.env('runways'),
          rws = rw ? [...new Set([...(rw.arrivals ?? []), ...(rw.departures ?? [])])] : [];
        c.emit({
          id: 'wind-lkpr',
          kind: 'weather',
          text: `Gusts to ${kmh} km/h at Praha-Ruzyně${rws.length && near.length ? `. Airport traffic is using runway${rws.length > 1 ? 's' : ''} ${rws.join(', ')}` : ''}.`,
          certainty: rws.length && near.length ? 'correlation' : 'observed',
          ...LKPR,
          weight: 0.62,
          evidence: near.slice(0, 4),
          sources: ['weather-now'],
        });
      }
    },
  },
  {
    id: 'vltava',
    run(c) {
      const rv = c.env('river');
      const gauges = c.entities('gauge').filter((g) => g.source === 'chmi-vltava');
      const high = gauges.filter((g) => Number(g.props.floodStage ?? 0) >= 1);
      const ferryAlert = c
        .events('transit-alert')
        .filter((e) => /\bP[1-7]\b|přívoz|ferry/i.test(e.title + ' ' + (e.detail ?? '')) && c.now - e.t < 24 * H);
      if (high.length) {
        const top = high.sort((a, b) => Number(b.props.floodStage) - Number(a.props.floodStage))[0];
        const stage = Number(top.props.floodStage);
        c.emit({
          id: 'vltava-flood',
          kind: 'river',
          text: `${top.label} is at flood degree ${stage} (${top.props.status})${ferryAlert.length ? `, coinciding with ${plural(ferryAlert.length, 'Vltava ferry disruption')}` : ''}.`,
          certainty: ferryAlert.length ? 'correlation' : 'observed',
          lat: top.lat,
          lon: top.lon,
          weight: 0.9 + stage * 0.03,
          evidence: [top, ...ferryAlert.slice(0, 3)],
        });
      } else if (rv?.change3hCm != null && rv.change3hCm >= 25) {
        const ch = gauges.find((g) => g.id === 'chmi-vltava:0-203-1-200100');
        c.emit({
          id: 'vltava-rise',
          kind: 'river',
          text: `${rv.station} has risen +${rv.change3hCm} cm over 3 hours (now ${rv.levelCm} cm${rv.flowM3s != null ? `, ${rv.flowM3s} m³/s` : ''}).`,
          certainty: 'observed',
          lat: ch?.lat ?? 50.0275,
          lon: ch?.lon ?? 14.3969,
          weight: 0.65,
          evidence: ch ? [ch] : [],
          sources: ['chmi-vltava'],
        });
      }
    },
  },
  {
    id: 'air-quality',
    run(c) {
      const air = c.env('air'),
        w = c.env('weather');
      if (!air) return;
      const pm10 = Number(air.pm10 ?? 0),
        pm25 = Number(air.pm25 ?? 0),
        aqi = Number(air.aqi ?? 0);
      if (pm10 < 50 && pm25 < 25 && aqi < 65) return;
      const calm = w?.windMps != null && w.windMps < 2.2;
      const stations = c.entities('sensor').filter((s) => s.source === 'air-quality');
      c.emit({
        id: 'air-elevated',
        kind: 'air-quality',
        text: `Prague air quality is ${String(air.category ?? 'elevated').toLowerCase()} (PM10 ${Math.round(pm10)} µg/m³, PM2.5 ${Math.round(pm25)} µg/m³)${calm ? ` with light wind (${w.windMps} m/s)` : ''}.`,
        certainty: calm ? 'correlation' : 'observed',
        ...PRG,
        weight: pm10 >= 80 || pm25 >= 40 ? 0.85 : 0.6,
        evidence: stations.slice(0, 4),
        sources: ['air-quality', ...(calm ? ['weather-now'] : [])],
      });
    },
  },
  {
    id: 'metro-disruption',
    run(c) {
      const alerts = c
        .events('transit-alert')
        .filter((e) => e.source === 'pid-alerts' && e.severity >= 2 && c.now - e.t < 6 * H);
      for (const [routeId, letter] of Object.entries(METRO)) {
        const trains = c.entities('subway').filter((e) => e.props.route === routeId && c.now - e.t < 3 * MIN);
        const b = c.baseline('metro:' + letter, trains.length);
        const hit = alerts.find(
          (a) =>
            (Array.isArray(a.props.routes) && (a.props.routes as string[]).includes(letter)) ||
            new RegExp(`\\bmetro\\s+${letter}\\b`, 'i').test(a.title),
        );
        if (hit && b.n > 120 && trains.length > 0 && trains.length < b.mean - 2 * b.sd) {
          c.emit({
            id: 'metro-thin:' + letter,
            kind: 'transit',
            text: `Only ${plural(trains.length, 'train')} reporting on Metro ${letter} (usual ${Math.round(b.mean)}) during: ${hit.title.replace(/\.$/, '')}.`,
            certainty: 'correlation',
            ...PRG,
            weight: 0.85,
            evidence: [hit, ...trains.slice(0, 3)],
          });
        } else if (hit) {
          c.emit({
            id: 'metro-alert:' + letter,
            kind: 'transit',
            text: `Metro ${letter} disruption: ${hit.title.replace(/\.$/, '')}.`,
            certainty: 'observed',
            ...PRG,
            weight: 0.78,
            evidence: [hit],
          });
        }
      }
    },
  },
  {
    id: 'aircraft-lkpr',
    run(c) {
      for (const a of c.entities('aircraft')) {
        const ty = String(a.props.type ?? ''),
          d = distM(a.lat, a.lon, LKPR.lat, LKPR.lon),
          vr = Number(a.props.vr ?? 0);
        if (!ty || d > 50000 || a.props.onGround === true || Number(a.alt) > 3000) continue;
        const big = /^(A38|B74|A34|MD11|A225|A124|B77F)/.test(ty),
          odd = !big && !ORDINARY.test(ty);
        if (!(big || odd) || vr > 1.5) continue;
        const label = String(a.props.typeName ?? ty);
        c.emit({
          id: 'rare:' + a.id,
          kind: 'air',
          text: `${/^[AEIOU]/i.test(label) ? 'An' : 'A'} ${label}${a.props.airline ? ` of ${a.props.airline}` : ''}${a.props.from ? ` from ${a.props.from}` : ''} is low near Prague${vr < -1.5 && d < 35000 ? ', descending' : ''}.`,
          certainty: 'observed',
          lat: a.lat,
          lon: a.lon,
          weight: big ? 0.8 : 0.55,
          evidence: [a],
        });
      }
      const air = c.entities('aircraft').filter((a) => distM(a.lat, a.lon, LKPR.lat, LKPR.lon) < 55000);
      const r = c.env('runways'),
        w = c.env('weather');
      if (r?.arrivals?.length) {
        const lowVis = w?.visibilityM != null && w.visibilityM < 1500;
        c.emit({
          id: 'rwy:' + r.arrivals.join('/') + '>' + (r.departures ?? []).join('/'),
          kind: 'air',
          text: `Václav Havel Airport is landing on runway ${r.arrivals.join(' and ')}${r.departures?.length ? ` and departing ${r.departures.join(' and ')}` : ''}, judging by tracks${lowVis ? ` in low visibility (${w.visibilityM} m)` : ''}.`,
          certainty: lowVis ? 'correlation' : 'inferred',
          ...LKPR,
          weight: lowVis ? 0.65 : 0.42,
          evidence: air.slice(0, 3),
          sources: lowVis ? ['weather-now'] : [],
        });
      }
    },
  },
  {
    id: 'sky-earth',
    run(c) {
      for (const e of c.events('satellite-pass')) {
        if (
          e.start &&
          e.start - c.now < 25 * MIN &&
          (e.end ?? e.start) > c.now &&
          /ISS|space station/i.test(e.title) &&
          !/unseen|not visible|daylight/i.test(e.title)
        ) {
          const w = c.env('weather'),
            clear = (w?.cloud ?? 1) < 0.5;
          c.emit({
            id: 'iss:' + e.id,
            kind: 'sky',
            text: `${e.title.replace(/\.$/, '')}${/\d:\d\d/.test(e.title) ? '' : ` at ${T(e.start)}`}. ${clear ? 'The sky is clear enough to see it' : 'Cloud may hide it'}.`,
            certainty: 'inferred',
            ...PRG,
            weight: 0.72,
            evidence: [e],
            sources: ['weather-now'],
          });
        }
      }
      const q = c
        .events('earthquake')
        .find((e) => c.now - e.t < 24 * H && e.lat != null && distM(e.lat, e.lon!, PRG.lat, PRG.lon) < 400000);
      if (q) {
        c.emit({
          id: 'quake:' + q.id,
          kind: 'earth',
          text: q.title,
          certainty: 'observed',
          lat: q.lat,
          lon: q.lon,
          t: q.t,
          weight: 0.7,
          evidence: [q],
        });
      }
    },
  },
  {
    id: 'nextbike',
    run(c) {
      const b = c.entities('bikeshare');
      if (b.length < 100) return;
      const avail = b.reduce((s, e) => s + (Number(e.props.bikes) || 0), 0);
      const empty = b.filter((e) => !(Number(e.props.bikes) > 0) && Number(e.props.capacity) >= 8);
      const zone = knot(empty, 700);
      if (zone.length >= 6) {
        c.emit({
          id: 'bikes-empty',
          kind: 'streets',
          text: `${zone.length} nextbike stations are empty around ${zone[0].label.split(/ - | \/ /)[0]}.`,
          certainty: 'observed',
          ...mid(zone),
          weight: 0.4,
          evidence: zone.slice(0, 6),
        });
      }
      const s = c.baseline('bikesAvail', avail);
      if (s.n > 200 && avail < s.mean - 3 * s.sd) {
        c.emit({
          id: 'bikes-out',
          kind: 'streets',
          text: `About ${Math.round((s.mean - avail) / 10) * 10} more nextbikes than usual are out across Prague.`,
          certainty: 'inferred',
          ...PRG,
          weight: 0.45,
          sources: ['nextbike'],
        });
      }
    },
  },
];
