// Ocean safety: official NWS marine/surf alerts plus measured swell.
//
// Beach flag systems are posted on-site by county lifeguard services
// and are not published as a feed, so nothing here claims a live flag colour or
// lifeguard staffing. What it does report is the official warning picture and
// the measured surf behind it, with the flag-equivalent derived from those and
// labelled as derived.

import { getAlerts, getSwell, compassPoint, type NwsAlert, type SwellReading } from "./marine";
import type { IslandProfile } from "./islands";

export interface OceanSafety {
  island: string;
  beach_reference: string;
  hazard_level: "low" | "moderate" | "high" | "extreme";
  hazard_basis: string;
  advisory_flag_equivalent: string;
  rip_current_risk: "low" | "moderate" | "high";
  active_alerts: NwsAlert[];
  surf: {
    wave_height_ft: number;
    dominant_period_s: number;
    direction: string | null;
    water_temp_f: number | null;
    station: string;
    observed_at: string;
  };
  swimming_conditions: string;
  sources: string[];
  updated_at: string;
  disclaimer: string;
}

const HIGH_SURF = /high surf|surf advisory|surf warning/i;
const SEVERE = /warning/i;
const RIP = /rip current/i;

// NWS severity is the primary signal; measured surf raises the floor when no
// alert is active, since a 10 ft face is hazardous whether or not it is
// advisory-level for that shore.
function assess(alerts: NwsAlert[], swell: SwellReading) {
  const hasWarning = alerts.some((a) => SEVERE.test(a.event) && HIGH_SURF.test(a.event));
  const hasAdvisory = alerts.some((a) => HIGH_SURF.test(a.event));
  const hasRip = alerts.some((a) => RIP.test(a.event) || RIP.test(a.headline ?? ""));
  const bigSurf = swell.wave_height_ft >= 8;
  const moderateSurf = swell.wave_height_ft >= 4;

  let hazard: OceanSafety["hazard_level"] = "low";
  let basis = `No active NWS surf alert; measured ${swell.wave_height_ft} ft at ${swell.station}.`;

  if (hasWarning) {
    hazard = "extreme";
    basis = "NWS High Surf Warning in effect for this island.";
  } else if (hasAdvisory || bigSurf) {
    hazard = "high";
    basis = hasAdvisory
      ? "NWS High Surf Advisory in effect for this island."
      : `No advisory posted, but measured surf is ${swell.wave_height_ft} ft at ${swell.station}.`;
  } else if (moderateSurf || alerts.length > 0) {
    hazard = "moderate";
    basis = alerts.length > 0
      ? `Active NWS alert: ${alerts.map((a) => a.event).join(", ")}.`
      : `Measured surf ${swell.wave_height_ft} ft at ${swell.station}.`;
  }

  const flag = { low: "green", moderate: "yellow", high: "red", extreme: "double red" }[hazard];
  const rip: OceanSafety["rip_current_risk"] =
    hasRip || hazard === "extreme" ? "high" : hazard === "high" || hazard === "moderate" ? "moderate" : "low";
  const swimming = {
    low: "Generally favourable. Swim near a lifeguard.",
    moderate: "Caution advised. Inexperienced swimmers should stay close to shore.",
    high: "Hazardous. Entry not advised except for experienced ocean users.",
    extreme: "Life-threatening surf. Stay out of the water and off exposed rocks and jetties.",
  }[hazard];

  return { hazard, basis, flag, rip, swimming };
}

export async function getOceanSafety(island: string, profile: IslandProfile): Promise<OceanSafety> {
  const [alerts, swell] = await Promise.all([getAlerts(profile), getSwell(profile)]);
  const { hazard, basis, flag, rip, swimming } = assess(alerts, swell);

  return {
    island,
    beach_reference: profile.beach,
    hazard_level: hazard,
    hazard_basis: basis,
    advisory_flag_equivalent: flag,
    rip_current_risk: rip,
    active_alerts: alerts,
    surf: {
      wave_height_ft: swell.wave_height_ft,
      dominant_period_s: swell.dominant_period_s,
      direction: compassPoint(swell.mean_direction_deg),
      water_temp_f: swell.water_temp_f,
      station: swell.station,
      observed_at: swell.observed_at,
    },
    swimming_conditions: swimming,
    sources: ["NOAA NWS active alerts", swell.source],
    updated_at: new Date().toISOString(),
    disclaimer:
      "Derived from NWS alerts and NDBC observations. Beach flags and lifeguard staffing are posted on-site by county ocean safety services and are not represented here. Not a substitute for posted warnings or lifeguard direction.",
  };
}
