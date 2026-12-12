import { describe, expect, it } from "vitest";
import { allRows, listRows, rankWeek, reasonsFor, weekOf, WEEKLY_CAPACITY } from "../shared/rank";
import type { Donor, DonorData, Gift, Touch } from "../shared/types";

const TODAY = "2026-12-12";
const donor = (id: string, data: Partial<DonorData> = {}): Donor => ({
  contactId: `c-${id}`,
  name: `Donor ${id}`,
  data: { donor_id: id, constituent_type: "Individual", has_phone: "yes", has_email: "yes", do_not_solicit: "no", ...data },
});
const input = (donors: Donor[], extra: { touches?: Touch[]; unthanked?: Gift[] } = {}) => ({
  donors, touches: extra.touches ?? [], unthanked: extra.unthanked ?? [], stewardship: [], today: TODAY,
});

describe("why a donor is on the list", () => {
  it("puts a recently failed monthly card first, as a call", () => {
    const d = donor("A", { monthly_status: "Card failed", monthly_amount: 50, last_gift_date: "2026-12-01", gave_fy26: "yes" });
    const [top] = reasonsFor(d, { today: TODAY, unthanked: [], touches: [] });
    expect(top.kind).toBe("card_failed");
    expect(top.action).toBe("Call");
    expect(top.text).toContain("11 days ago");
  });

  it("treats a card that failed long ago as cold, below a society donor who has not renewed", () => {
    const stale = donor("A", { monthly_status: "Card failed", monthly_amount: 25, last_gift_date: "2024-08-01" });
    const society = donor("B", { gave_fy26: "yes", gave_fy27: "no", giving_society_fy26: "Tier 3", lifetime_giving: 20000 });
    const week = rankWeek(input([stale, society]));
    expect(week.map((r) => r.donor.data.donor_id)).toEqual(["B", "A"]);
  });

  it("uses email or a card when there is no phone on file", () => {
    const d = donor("A", { monthly_status: "Card failed", has_phone: "no", last_gift_date: "2026-12-01" });
    expect(reasonsFor(d, { today: TODAY, unthanked: [], touches: [] })[0].action).toBe("Email");
  });

  it("flags an unthanked gift of $100 or more, and ignores a smaller one", () => {
    const d = donor("A", { gave_fy27: "yes" });
    const gift = (amount: number): Gift => ({ gift_id: `G${amount}`, donor_id: "A", gift_date: "2026-12-02", amount, acknowledged: "no" });
    expect(reasonsFor(d, { today: TODAY, unthanked: [gift(250)], touches: [] })[0].kind).toBe("unthanked");
    expect(reasonsFor(d, { today: TODAY, unthanked: [gift(40)], touches: [] })).toEqual([]);
  });
});

describe("this week's list", () => {
  it("never asks a do-not-solicit donor for a gift, but still thanks them", () => {
    const lapsed = donor("A", { do_not_solicit: "yes", gave_fy26: "yes", gave_fy27: "no", lifetime_giving: 5000 });
    const owed = donor("B", { do_not_solicit: "yes", gave_fy27: "yes" });
    const unthanked: Gift[] = [{ gift_id: "G1", donor_id: "B", gift_date: "2026-12-02", amount: 300, acknowledged: "no" }];
    const week = rankWeek(input([lapsed, owed], { unthanked }));
    expect(week.map((r) => r.donor.data.donor_id)).toEqual(["B"]);
    expect(week[0].reason.ask).toBe(false);
  });

  it("leaves out a donor contacted in the last two weeks", () => {
    const d = donor("A", { gave_fy26: "yes", gave_fy27: "no", lifetime_giving: 900 });
    const touches: Touch[] = [{ touch_id: "T1", donor_id: "A", date: "2026-12-05", contact_type: "Phone call", outcome: "Left voicemail" }];
    expect(rankWeek(input([d], { touches }))).toEqual([]);
    expect(rankWeek(input([d]))).toHaveLength(1);
  });

  it("keeps a failed card on the list even after a recent contact", () => {
    const d = donor("A", { monthly_status: "Card failed", monthly_amount: 30, last_gift_date: "2026-11-20" });
    const touches: Touch[] = [{ touch_id: "T1", donor_id: "A", date: "2026-12-08", contact_type: "Failed-card follow-up", outcome: "No answer" }];
    expect(rankWeek(input([d], { touches }))).toHaveLength(1);
  });

  it("stays within what the team can do in a week, with more than one kind of reason", () => {
    const many = [
      ...Array.from({ length: 30 }, (_, i) => donor(`L${i}`, { gave_fy26: "yes", gave_fy27: "no", lifetime_giving: 200 + i })),
      ...Array.from({ length: 30 }, (_, i) => donor(`N${i}`, { first_gift_date: "2026-11-15", last_gift_amount: 100 + i, gave_fy27: "yes" })),
      ...Array.from({ length: 30 }, (_, i) => donor(`S${i}`, { gave_fy26: "yes", gave_fy27: "no", giving_society_fy26: "Tier 1", lifetime_giving: 3000 + i })),
    ];
    const week = rankWeek(input(many));
    expect(week.length).toBeLessThanOrEqual(WEEKLY_CAPACITY);
    expect(new Set(week.map((r) => r.reason.kind)).size).toBe(3);
  });

  it("plans the coming week from Friday on", () => {
    expect(weekOf("2026-12-12")).toBe("2026-12-14"); // a Saturday
    expect(weekOf("2026-12-09")).toBe("2026-12-07"); // a Wednesday
  });
});

describe("standing lists", () => {
  it("lists every donor with the reason, whatever their strongest reason is", () => {
    const d = donor("A", { monthly_status: "Card failed", last_gift_date: "2026-12-01", volunteer_hours_12mo: 40, gift_count: 6 });
    const rows = listRows(allRows(input([d])), ["volunteer"]);
    expect(rows).toHaveLength(1);
    expect(rows[0].reason.kind).toBe("volunteer");
  });
});
