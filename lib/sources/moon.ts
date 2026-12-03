// Moon phase, computed rather than fetched — it is a function of the date, so
// there is nothing to look up.
//
// Uses the conventional mean-synodic-month approximation from a known new moon
// (2000-01-06 18:14 UTC). Good to within a few hours, which is well inside the
// resolution of a named phase and an illumination percentage.

const SYNODIC_DAYS = 29.530588853;
const KNOWN_NEW_MOON_MS = Date.UTC(2000, 0, 6, 18, 14);

export interface MoonPhase {
  date: string;
  phase: string;
  illumination_pct: number;
  age_days: number;
  days_to_full_moon: number;
  days_to_new_moon: number;
  timezone: string;
  method: string;
}

function phaseName(age: number): string {
  const f = age / SYNODIC_DAYS;
  if (f < 0.02 || f >= 0.98) return "New Moon";
  if (f < 0.23) return "Waxing Crescent";
  if (f < 0.27) return "First Quarter";
  if (f < 0.48) return "Waxing Gibbous";
  if (f < 0.52) return "Full Moon";
  if (f < 0.73) return "Waning Gibbous";
  if (f < 0.77) return "Last Quarter";
  return "Waning Crescent";
}

export function getMoonPhase(dateStr?: string): MoonPhase {
  const date = dateStr ? new Date(`${dateStr}T12:00:00Z`) : new Date();
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid date: ${dateStr}`);

  const ageDays = (((date.getTime() - KNOWN_NEW_MOON_MS) / 86400000) % SYNODIC_DAYS + SYNODIC_DAYS) % SYNODIC_DAYS;

  // Illuminated fraction of the disc, from the phase angle.
  const illumination = (1 - Math.cos((2 * Math.PI * ageDays) / SYNODIC_DAYS)) / 2;

  const toFull = (SYNODIC_DAYS / 2 - ageDays + SYNODIC_DAYS) % SYNODIC_DAYS;
  const toNew = (SYNODIC_DAYS - ageDays) % SYNODIC_DAYS;

  return {
    date: date.toISOString().slice(0, 10),
    phase: phaseName(ageDays),
    illumination_pct: Number((illumination * 100).toFixed(1)),
    age_days: Number(ageDays.toFixed(2)),
    days_to_full_moon: Number(toFull.toFixed(1)),
    days_to_new_moon: Number(toNew.toFixed(1)),
    timezone: "America/New_York",
    method: "Mean synodic month from a reference new moon (±a few hours).",
  };
}
