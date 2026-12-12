// The three numbers at the top of the Donor Desk, worked out from the same records as the list.
import { daysBetween, type RankInput } from "./rank";
import type { RankedDonor, ReasonKind, Touch } from "./types";

/** A reason at or above this score is time-sensitive: act this week or lose the moment. */
export const HOT_SCORE = 75;

export const KIND_LABEL: Record<ReasonKind, string> = {
  card_failed: "Monthly gift card declined",
  unthanked: "Thank-you owed",
  first_gift: "New donor",
  society_lapsed: "Society, not renewed",
  lapsed: "Not yet this year",
  monthly_ended: "Ended monthly",
  volunteer: "Volunteer",
  listed: "On this list",
};

export interface Kpis {
  calls: {
    /** Calls on this week's list. */
    planned: number;
    /** Calls logged since Monday. */
    made: number;
    /** Every touch logged, by week, oldest first. */
    weeks: Array<{ weekOf: string; touches: number; calls: number }>;
  };
  hot: {
    count: number;
    byKind: Array<{ kind: ReasonKind; label: string; count: number }>;
  };
  renewal: {
    /** Donors who gave last fiscal year. */
    lastYear: number;
    /** Of those, how many have given this fiscal year. */
    renewed: number;
    notYet: number;
    /** What the not-yet donors gave in their most recent gift, added up. */
    lastGiftsNotYet: number;
  };
}

const DAY = 86_400_000;
const isCall = (t: Touch) => t.contact_type === "Phone call" || t.contact_type === "Failed-card follow-up";

/** The Monday of the week a date falls in. */
function mondayOf(iso: string): string {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export function computeKpis(input: RankInput, rows: RankedDonor[], week: RankedDonor[], weeksShown = 8): Kpis {
  const thisMonday = mondayOf(input.today);

  const weeks = Array.from({ length: weeksShown }, (_, i) => {
    const weekOf = new Date(Date.parse(thisMonday) - (weeksShown - 1 - i) * 7 * DAY).toISOString().slice(0, 10);
    return { weekOf, touches: 0, calls: 0 };
  });
  for (const t of input.touches) {
    if (!t.date) continue;
    const slot = weeks.find((w) => w.weekOf === mondayOf(t.date!));
    if (!slot) continue;
    slot.touches++;
    if (isCall(t)) slot.calls++;
  }

  const hotRows = rows.filter((r) => r.reason.score >= HOT_SCORE);
  const byKind = new Map<ReasonKind, number>();
  for (const r of hotRows) byKind.set(r.reason.kind, (byKind.get(r.reason.kind) ?? 0) + 1);

  const lastYear = input.donors.filter((d) => d.data.gave_fy26 === "yes");
  const notYet = lastYear.filter((d) => d.data.gave_fy27 !== "yes");

  return {
    calls: {
      planned: week.filter((r) => r.reason.action === "Call").length,
      made: input.touches.filter((t) => t.date && isCall(t) && daysBetween(thisMonday, t.date) >= 0).length,
      weeks,
    },
    hot: {
      count: hotRows.length,
      byKind: [...byKind.entries()]
        .map(([kind, count]) => ({ kind, label: KIND_LABEL[kind], count }))
        .sort((a, b) => b.count - a.count),
    },
    renewal: {
      lastYear: lastYear.length,
      renewed: lastYear.length - notYet.length,
      notYet: notYet.length,
      lastGiftsNotYet: Math.round(notYet.reduce((sum, d) => sum + (d.data.last_gift_amount ?? 0), 0)),
    },
  };
}
