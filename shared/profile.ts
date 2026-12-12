// What the donor record shows beyond the export: who this is, how to reach them, a score card,
// and the next touch that makes sense.
//
// HALF OF THIS IS MADE UP, AND SAYS SO. The export has no job, no net worth and no social handles.
// Until enrichment fills them in, `sampleProfile` invents them from the donor ID so the layout can
// be judged, and every invented value carries `sample: true` so the page can label it. The parts
// built from the export (giving, frequency, recency, touches) are real.
import { daysBetween, shortDate, usd } from "./rank";
import type { Donor, RankedDonor, Reason, Touch } from "./types";

const ORGANIZATION_TYPES = new Set(["Business", "Foundation", "Faith or civic group"]);
export const isOrganization = (donor: Donor) => ORGANIZATION_TYPES.has(donor.data.constituent_type ?? "");

/** A steady number from a donor ID, so the same donor always gets the same invented profile. */
export function seedOf(id: string, salt = ""): number {
  return [...(id + salt)].reduce((n, ch) => (Math.imul(n, 31) + ch.charCodeAt(0)) >>> 0, 7);
}
const pick = <T,>(list: T[], id: string, salt: string): T => list[seedOf(id, salt) % list.length];

export type Platform = "linkedin" | "facebook" | "instagram" | "x" | "website";
export interface SampleProfile {
  sample: true;
  headline: string;
  history: string[];
  netWorthBand: string;
  capacityPoints: number;
  socials: Array<{ platform: Platform; handle: string }>;
  bestTime: string;
}

const TITLES = ["Owner", "Regional Sales Director", "Nurse Practitioner", "Retired Petroleum Engineer", "Controller", "Real Estate Broker", "High School Principal", "Orthodontist", "Operations Manager", "Attorney"];
const EMPLOYERS = ["Piney Woods Dental", "Tall Timber Engineering", "Lakeside Title Co.", "Magnolia Ridge Builders", "San Jacinto Supply", "Woodland Creek Realty", "Bluebonnet Family Clinic", "Lone Pine Logistics"];
const EARLIER = ["Project Manager, 2014 to 2019", "Account Executive, 2011 to 2016", "Board member, local chamber of commerce", "Field Engineer, 2003 to 2012", "Staff Accountant, 2008 to 2013", "Teacher, 2001 to 2010"];
const BEST_TIMES = ["Tue to Thu, 4 to 6 pm", "Weekday mornings before 9", "Wed and Thu at lunch", "Tue evenings"];
const BANDS: Array<[string, number]> = [["$250K to $500K", 3], ["$500K to $1M", 5], ["$1M to $5M", 8], ["$5M and up", 10]];

/** An invented profile. Capacity leans on real giving, so a large donor is not shown as modest. */
export function sampleProfile(donor: Donor): SampleProfile {
  const id = donor.data.donor_id;
  const slug = donor.name.toLowerCase().replace(/&.*/, "").trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const lifetime = donor.data.lifetime_giving ?? 0;
  const floor = lifetime >= 10000 ? 2 : lifetime >= 2500 ? 1 : 0;
  const [netWorthBand, capacityPoints] = BANDS[Math.min(3, floor + (seedOf(id, "worth") % 2))];
  if (isOrganization(donor)) {
    return {
      sample: true,
      headline: `${donor.data.constituent_type}, giving decisions made by the ${pick(["owner", "community relations lead", "board treasurer", "office manager"], id, "who")}`,
      history: [pick(["Sponsored the gala in past years", "Hosts an employee food drive each fall", "Matches employee gifts"], id, "h1")],
      netWorthBand: pick(["Annual giving budget under $25K", "Annual giving budget $25K to $100K", "Annual giving budget over $100K"], id, "budget"),
      capacityPoints,
      socials: [
        { platform: "website", handle: `${slug}.example` },
        { platform: "linkedin", handle: `company/${slug}` },
        { platform: "facebook", handle: slug },
      ],
      bestTime: "Weekdays, 9 to 11 am",
    };
  }
  const all: Array<{ platform: Platform; handle: string }> = [
    { platform: "linkedin", handle: `in/${slug}` },
    { platform: "facebook", handle: slug.replace(/-/g, ".") },
    { platform: "instagram", handle: `@${slug.replace(/-/g, "_")}` },
    { platform: "x", handle: `@${slug.replace(/-/g, "")}` },
  ];
  return {
    sample: true,
    headline: `${pick(TITLES, id, "title")} at ${pick(EMPLOYERS, id, "employer")}`,
    history: [pick(EARLIER, id, "h1"), pick(EARLIER, id, "h2")].filter((v, i, a) => a.indexOf(v) === i),
    netWorthBand,
    capacityPoints,
    // Not everyone is everywhere: LinkedIn always, the rest by the draw.
    socials: all.filter((_, i) => i === 0 || seedOf(id, `social${i}`) % 3 !== 0),
    bestTime: pick(BEST_TIMES, id, "time"),
  };
}

export interface ScoreLine {
  label: string;
  points: number;
  max: number;
  detail: string;
  /** True when the line rests on invented profile data. */
  sample?: boolean;
}
export interface ScoreCard {
  total: number;
  verdict: "Reach out now" | "Reach out this week" | "Keep warm";
  lines: ScoreLine[];
}

/**
 * Why this donor, as points out of 100. Frequency counts most after urgency: someone who gives
 * often is the relationship most worth protecting.
 */
export function scoreCard(donor: Donor, reasons: Reason[], today: string, profile: SampleProfile): ScoreCard {
  const d = donor.data;
  const top = reasons[0];
  const gifts = d.gift_count ?? 0;
  const lifetime = d.lifetime_giving ?? 0;
  const sinceGift = d.last_gift_date ? daysBetween(d.last_gift_date, today) : null;
  const lines: ScoreLine[] = [
    {
      label: "Urgency", max: 30,
      points: top ? Math.round((Math.min(top.score, 110) / 110) * 30) : 0,
      detail: top ? top.text : "Nothing calls for a contact right now",
    },
    {
      label: "Giving frequency", max: 25,
      points: Math.round(Math.min(gifts / 12, 1) * 25),
      detail: `${gifts} ${gifts === 1 ? "gift" : "gifts"} since 2024` + (d.monthly_status === "Active" ? ", gives monthly" : ""),
    },
    {
      label: "Giving level", max: 15,
      points: lifetime >= 10000 ? 15 : lifetime >= 2500 ? 12 : lifetime >= 1000 ? 9 : lifetime >= 250 ? 6 : lifetime > 0 ? 3 : 0,
      detail: `${usd(lifetime)} since 2024, largest gift ${usd(d.largest_gift)}`,
    },
    {
      label: "Recency", max: 10,
      points: sinceGift === null ? 0 : sinceGift <= 60 ? 10 : sinceGift <= 180 ? 7 : sinceGift <= 365 ? 4 : 1,
      detail: sinceGift === null ? "No gift on record" : `Last gift ${shortDate(d.last_gift_date, true)}, ${sinceGift} days ago`,
    },
    {
      label: "Capacity", max: 10, sample: true,
      points: profile.capacityPoints,
      detail: `${isOrganization(donor) ? "" : "Estimated net worth "}${profile.netWorthBand}. ${profile.headline}`,
    },
    {
      label: "Connection", max: 10,
      points: Math.min(10, ((d.volunteer_hours_12mo ?? 0) > 0 ? 4 : 0) + (d.events_attended ? 3 : 0) + (d.giving_society_fy26 ? 3 : 0)),
      detail: [
        (d.volunteer_hours_12mo ?? 0) > 0 ? `volunteered ${d.volunteer_hours_12mo} hours` : "",
        d.events_attended ? `attended ${d.events_attended.split(";").length} events` : "",
        d.giving_society_fy26 ? `${d.giving_society_fy26} giving society` : "",
      ].filter(Boolean).join(", ") || "No volunteering, events or giving society on record",
    },
  ];
  const total = lines.reduce((sum, l) => sum + l.points, 0);
  return { total, verdict: total >= 60 ? "Reach out now" : total >= 40 ? "Reach out this week" : "Keep warm", lines };
}

export interface DonorLevel {
  name: "Major donor" | "Leadership donor" | "Sustaining donor" | "Supporter" | "Friend";
  /** How large: 2 gets the sack of gold, 1 the dollar sign, 0 neither. */
  size: 0 | 1 | 2;
}
/** The donor's level by giving since 2024, for a badge that reads at a glance. */
export function donorLevel(donor: Donor): DonorLevel {
  const total = donor.data.lifetime_giving ?? 0;
  if (total >= 10000) return { name: "Major donor", size: 2 };
  if (total >= 2500) return { name: "Leadership donor", size: 1 };
  if (total >= 1000) return { name: "Sustaining donor", size: 1 };
  if (total >= 250) return { name: "Supporter", size: 0 };
  return { name: "Friend", size: 0 };
}

/** Hot: act before the moment passes. Cold: gave long ago and nobody has been in touch. */
export function temperature(row: Pick<RankedDonor, "reason" | "lastTouch" | "donor">, today: string): "hot" | "cold" | null {
  if (row.reason.score >= 75) return "hot";
  const sinceGift = row.donor.data.last_gift_date ? daysBetween(row.donor.data.last_gift_date, today) : Infinity;
  const sinceTouch = row.lastTouch?.date ? daysBetween(row.lastTouch.date, today) : Infinity;
  return sinceGift > 300 && sinceTouch > 180 ? "cold" : null;
}

/** When the donor was last reached, in words. */
export function lastReached(touches: Touch[], today: string): { headline: string; detail: string } {
  const last = [...touches].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))[0];
  if (!last?.date) return { headline: "Never", detail: "No contact on record" };
  const days = daysBetween(last.date, today);
  return {
    headline: days === 0 ? "Today" : days === 1 ? "Yesterday" : `${days} days ago`,
    detail: `${shortDate(last.date, true)}: ${last.contact_type}, ${(last.outcome ?? "").toLowerCase()}${last.staff_role ? `, by ${last.staff_role}` : ""}`,
  };
}

/** The next touch that makes most sense, from the reason, the channels on file and the plan. */
export function suggestedNext(donor: Donor, reason: Reason | undefined, profile: SampleProfile, nextReachOut?: string): { headline: string; detail: string } {
  if (nextReachOut) return { headline: `Follow up on ${shortDate(nextReachOut, true)}`, detail: "A reach-out date is already set for this donor." };
  if (!reason) return { headline: "No touch needed yet", detail: "Nothing calls for a contact. Keep them on the newsletter." };
  const phone = donor.data.has_phone === "yes";
  switch (reason.action) {
    case "Call":
      return { headline: "Call this week", detail: `Best window: ${profile.bestTime}. If there is no answer, ${phone ? "text the same day" : "send a card"}.` };
    case "Visit":
      return { headline: "Ask for a visit", detail: "Offer a 20-minute coffee or a warehouse tour before December 31." };
    case "Email":
      return { headline: "Email today", detail: "No phone on file. Send the note, then a handwritten card if there is no reply in three days." };
    default:
      return { headline: "Send a handwritten card", detail: reason.ask ? "Mail it by Thursday, then call in two weeks." : "Mail it by Thursday. No ask in this one." };
  }
}
