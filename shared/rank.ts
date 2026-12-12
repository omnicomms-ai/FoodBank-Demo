// The rules for who gets contacted first, and why.
//
// These are plain rules a person can read and change, on purpose: staff need to trust why a
// donor is on the list, and "the model said so" is not a reason they can check in Raiser's Edge.
// Every reason is built from fields of the export, and names nobody.
import type { Action, Donor, Gift, RankedDonor, Reason, ReasonKind, Stewardship, Touch } from "./types";

export interface RankInput {
  donors: Donor[];
  touches: Touch[];
  /** Gifts not yet acknowledged. */
  unthanked: Gift[];
  stewardship: Stewardship[];
  /** ISO date, e.g. 2026-12-12. */
  today: string;
}

/** How many contacts the team can make in a week. A part-time coordinator works three days. */
export const WEEKLY_CAPACITY = 22;
/** A donor contacted this recently is left alone, unless something new happened since. */
export const QUIET_DAYS = 14;
/** Thank a gift of this size or more personally. */
export const THANK_FLOOR = 100;
/** No more than this many of one kind of reason in a week, so the list stays varied. */
const PER_KIND_CAP: Record<ReasonKind, number> = {
  card_failed: 6,
  unthanked: 6,
  society_lapsed: 4,
  first_gift: 4,
  lapsed: 4,
  monthly_ended: 2,
  volunteer: 2,
  listed: 0,
};
/** A failed card is urgent while the last good gift is this recent; after that it has gone cold. */
const CARD_FAILURE_FRESH_DAYS = 120;

const yes = (v?: string) => v === "yes";
const day = 86_400_000;
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / day);
export const usd = (n?: number) =>
  "$" + (n ?? 0).toLocaleString("en-US", { maximumFractionDigits: (n ?? 0) % 1 === 0 ? 0 : 2 });
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function shortDate(iso?: string, withYear = false): string {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}${withYear ? `, ${y}` : ""}`;
}

/** The giving season starts October 1: most gifts arrive between then and Christmas. */
export function seasonStart(today: string): string {
  const [y, m] = today.split("-").map(Number);
  return `${m >= 10 ? y : y - 1}-10-01`;
}

/** The Monday of the week being planned: this week's, or next week's from Friday on. */
export function weekOf(today: string): string {
  const d = new Date(today + "T12:00:00Z");
  const dow = d.getUTCDay(); // 0 Sunday
  const toMonday = dow === 0 ? 1 : dow >= 5 ? 8 - dow : 1 - dow;
  d.setUTCDate(d.getUTCDate() + toMonday);
  return d.toISOString().slice(0, 10);
}

const preferred = (d: Donor, wanted: Action): Action =>
  wanted === "Call" && !yes(d.data.has_phone) ? (yes(d.data.has_email) ? "Email" : "Card") : wanted;

/** Every reason this donor is worth a contact, strongest first. */
export function reasonsFor(donor: Donor, ctx: { today: string; unthanked: Gift[]; touches: Touch[] }): Reason[] {
  const d = donor.data;
  const out: Reason[] = [];
  const lastTouchDate = ctx.touches.reduce((max, t) => ((t.date ?? "") > max ? t.date ?? "" : max), "");

  if (d.monthly_status === "Card failed") {
    const ago = d.last_gift_date ? daysBetween(d.last_gift_date, ctx.today) : null;
    const fresh = ago !== null && ago <= CARD_FAILURE_FRESH_DAYS;
    out.push({
      kind: "card_failed",
      text:
        `Monthly ${usd(d.monthly_amount)} card failed` +
        (ago === null ? "" : fresh ? `, last gift went through ${ago} days ago` : `, no gift since ${shortDate(d.last_gift_date, true)}`),
      // A recent failure is the most recoverable gift on the sheet. An old one is a lapsed donor.
      score: (fresh ? 100 : 50) + Math.min((d.monthly_amount ?? 0) / 10, 20),
      action: preferred(donor, "Call"),
      ask: false,
    });
  }

  const owed = ctx.unthanked.filter((g) => (g.amount ?? 0) >= THANK_FLOOR).sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0));
  if (owed.length > 0) {
    const g = owed[0];
    out.push({
      kind: "unthanked",
      text: `Gave ${usd(g.amount)} on ${shortDate(g.gift_date)}, not thanked yet` + (owed.length > 1 ? ` (and ${owed.length - 1} more)` : ""),
      score: 85 + Math.min((g.amount ?? 0) / 100, 14),
      action: preferred(donor, (g.amount ?? 0) >= 1000 ? "Call" : "Card"),
      ask: false,
    });
  }

  if (d.first_gift_date && d.first_gift_date >= seasonStart(ctx.today)) {
    const welcomed = lastTouchDate >= d.first_gift_date;
    out.push({
      kind: "first_gift",
      text: `First gift ${shortDate(d.first_gift_date)} (${usd(d.last_gift_amount)})` + (welcomed ? ", welcomed" : ", no welcome yet"),
      score: (welcomed ? 10 : 60) + Math.min((d.last_gift_amount ?? 0) / 25, 20),
      action: preferred(donor, (d.last_gift_amount ?? 0) >= 500 ? "Call" : "Card"),
      ask: false,
    });
  }

  const lapsed = yes(d.gave_fy26) && !yes(d.gave_fy27);
  if (lapsed && d.giving_society_fy26) {
    out.push({
      kind: "society_lapsed",
      text: `${d.giving_society_fy26} giving society last year, no gift yet this year. ${usd(d.lifetime_giving)} since 2024`,
      score: 75 + Math.min((d.lifetime_giving ?? 0) / 500, 20),
      action: d.assigned_to === "Development Director" ? "Visit" : preferred(donor, "Call"),
      ask: true,
    });
  } else if (lapsed) {
    // Someone who gave at this time last year is the likeliest to give again if asked now.
    const sameSeason = d.last_gift_date ? ["11", "12"].includes(d.last_gift_date.slice(5, 7)) : false;
    out.push({
      kind: "lapsed",
      text: `Gave last year (${usd(d.last_gift_amount)} on ${shortDate(d.last_gift_date, true)}), nothing yet this year`,
      score: 30 + Math.min((d.lifetime_giving ?? 0) / 100, 30) + (sameSeason ? 8 : 0),
      action: preferred(donor, (d.lifetime_giving ?? 0) >= 500 ? "Call" : "Card"),
      ask: true,
    });
  }

  if (d.monthly_status === "Ended by donor") {
    out.push({
      kind: "monthly_ended",
      text: `Ended a monthly ${usd(d.monthly_amount)} gift`,
      score: 45 + Math.min((d.monthly_amount ?? 0) / 10, 10),
      action: preferred(donor, "Call"),
      ask: true,
    });
  }

  const hours = d.volunteer_hours_12mo ?? 0;
  if (hours >= 20 && (d.gift_count ?? 0) >= 1) {
    out.push({
      kind: "volunteer",
      text: `Volunteered ${hours} hours this year and gave ${d.gift_count} ${d.gift_count === 1 ? "time" : "times"}`,
      score: 20 + Math.min(hours / 4, 15),
      action: "Card",
      ask: false,
    });
  }

  return out.sort((a, b) => b.score - a.score);
}

/** Who should act: the staff member the donor is assigned to, or the usual role for the action. */
export function ownerFor(donor: Donor, reason: Reason): string {
  if (donor.data.assigned_to) return donor.data.assigned_to;
  if (reason.action === "Visit") return "Development Director";
  return reason.ask ? "Development Coordinator" : "Donor Relations";
}

interface Indexed {
  touchesByDonor: Map<string, Touch[]>;
  unthankedByDonor: Map<string, Gift[]>;
  planByDonor: Map<string, Stewardship>;
}

function index(input: RankInput): Indexed {
  const group = <T extends { donor_id: string }>(rows: T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) (m.get(r.donor_id) ?? m.set(r.donor_id, []).get(r.donor_id)!).push(r);
    return m;
  };
  return {
    touchesByDonor: group(input.touches),
    unthankedByDonor: group(input.unthanked),
    planByDonor: new Map(input.stewardship.map((s) => [s.donor_id, s])),
  };
}

/** A donor's three most recent touches, newest first. */
export function recentOf(touches: Touch[]): Touch[] {
  return [...touches].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")).slice(0, 3);
}

/** Every donor with at least one reason, as list rows. Reasons that ask are dropped for do-not-solicit donors. */
export function allRows(input: RankInput): RankedDonor[] {
  const ix = index(input);
  const rows: RankedDonor[] = [];
  for (const donor of input.donors) {
    const id = donor.data.donor_id;
    const touches = ix.touchesByDonor.get(id) ?? [];
    let reasons = reasonsFor(donor, { today: input.today, unthanked: ix.unthankedByDonor.get(id) ?? [], touches });
    if (yes(donor.data.do_not_solicit)) reasons = reasons.filter((r) => !r.ask);
    if (reasons.length === 0) continue;
    const lastTouch = touches.reduce<Touch | undefined>((best, t) => (!best || (t.date ?? "") > (best.date ?? "") ? t : best), undefined);
    rows.push({
      donor,
      reason: reasons[0],
      others: reasons.slice(1),
      owner: ownerFor(donor, reasons[0]),
      lastTouch,
      recentTouches: recentOf(touches),
      nextReachOut: ix.planByDonor.get(id)?.next_reach_out,
    });
  }
  return rows.sort((a, b) => b.reason.score - a.reason.score);
}

/**
 * This week's list: the strongest rows the team has time for.
 *
 * Left out: a donor contacted in the last two weeks (unless their card failed, or a gift arrived
 * since), and a donor whose next reach-out is set for a later week. A reach-out due this week
 * moves the donor up.
 */
export function rankWeek(input: RankInput, capacity = WEEKLY_CAPACITY): RankedDonor[] {
  const monday = weekOf(input.today);
  const sunday = new Date(Date.parse(monday) + 6 * day).toISOString().slice(0, 10);
  const candidates: RankedDonor[] = [];
  for (const row of allRows(input)) {
    const { reason, lastTouch, nextReachOut } = row;
    if (reason.kind === "first_gift" && reason.text.endsWith("welcomed")) continue;
    if (nextReachOut && nextReachOut > sunday) continue;
    const quiet = lastTouch?.date ? daysBetween(lastTouch.date, input.today) < QUIET_DAYS : false;
    if (quiet && reason.kind !== "card_failed" && reason.kind !== "unthanked" && !(nextReachOut && nextReachOut <= sunday)) continue;
    const due = nextReachOut && nextReachOut <= sunday ? 15 : 0;
    candidates.push(due ? { ...row, reason: { ...reason, score: reason.score + due } } : row);
  }
  candidates.sort((a, b) => b.reason.score - a.reason.score);
  const used: Partial<Record<ReasonKind, number>> = {};
  const week: RankedDonor[] = [];
  for (const row of candidates) {
    const cap = PER_KIND_CAP[row.reason.kind];
    const n = used[row.reason.kind] ?? 0;
    if (n >= cap) continue;
    used[row.reason.kind] = n + 1;
    week.push(row);
    if (week.length >= capacity) break;
  }
  return week;
}

/** The standing lists. Each is every donor holding one kind of reason. */
export const LISTS: Array<{ id: string; name: string; kinds: ReasonKind[] }> = [
  { id: "card-failed", name: "Card failed", kinds: ["card_failed"] },
  { id: "unthanked", name: `Unthanked, ${usd(THANK_FLOOR)} and up`, kinds: ["unthanked"] },
  { id: "first-gift", name: "First gift this season", kinds: ["first_gift"] },
  { id: "lapsed", name: "Gave last year, not this year", kinds: ["society_lapsed", "lapsed"] },
  { id: "monthly-ended", name: "Ended monthly giving", kinds: ["monthly_ended"] },
  { id: "volunteers", name: "Volunteers who give", kinds: ["volunteer"] },
];

/** A standing list's rows: each donor shown with the reason that put them on it. */
export function listRows(rows: RankedDonor[], kinds: ReasonKind[]): RankedDonor[] {
  const out: RankedDonor[] = [];
  for (const row of rows) {
    const all = [row.reason, ...row.others];
    const hit = all.find((r) => kinds.includes(r.kind));
    if (hit) out.push({ ...row, reason: hit, others: all.filter((r) => r !== hit) });
  }
  return out.sort((a, b) => b.reason.score - a.reason.score);
}
