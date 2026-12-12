// The shapes the portal works in, as zod schemas with the types inferred from them.
// Field names match the object types in blueprint/mcfb.json, so a record read from OmniCommsAI
// is checked against its schema and then used as it arrives.
import { z } from "zod";

/** A number field, accepted as a number or a numeric string. */
const amount = z.coerce.number().optional();
const text = z.string().optional();

/** The `donor_record` object: the donor's row from the Raiser's Edge query. */
export const donorDataSchema = z.object({
  donor_id: z.string().min(1),
  constituent_type: text,
  zip: text,
  has_email: text,
  has_phone: text,
  do_not_solicit: text,
  assigned_to: text,
  first_gift_date: text,
  first_gift_channel: text,
  last_gift_date: text,
  last_gift_amount: amount,
  gift_count: amount,
  lifetime_giving: amount,
  largest_gift: amount,
  gave_fy25: text,
  gave_fy26: text,
  gave_fy27: text,
  monthly_status: text,
  monthly_amount: amount,
  giving_society_fy26: text,
  volunteer_hours_12mo: amount,
  events_attended: text,
});
export type DonorData = z.infer<typeof donorDataSchema>;

/** A donor: the OmniCommsAI contact plus its donor record. */
export const donorSchema = z.object({
  contactId: z.string(),
  name: z.string(),
  avatarUrl: z.string().nullable().optional(),
  data: donorDataSchema,
});
export type Donor = z.infer<typeof donorSchema>;

/** The `gift` object. */
export const giftSchema = z.object({
  gift_id: z.string().min(1),
  donor_id: z.string().min(1),
  gift_date: text,
  amount,
  payment_method: text,
  appeal_code: text,
  fund: text,
  gift_type: text,
  acknowledged: text,
  acknowledged_on: text,
});
export type Gift = z.infer<typeof giftSchema>;

/** The `touch` object: one staff contact with a donor. */
export const touchSchema = z.object({
  touch_id: z.string().min(1),
  donor_id: z.string().min(1),
  date: text,
  staff_role: text,
  contact_type: text,
  outcome: text,
  note: text,
  logged_in: text,
});
export type Touch = z.infer<typeof touchSchema>;

/** The `stewardship` object: what happens next, and what the AI Teammate has prepared. */
export const stewardshipSchema = z.object({
  donor_id: z.string().min(1),
  next_reach_out: text,
  draft_text: text,
  draft_status: text,
  draft_updated: text,
  enrichment: text,
  enriched_on: text,
});
export type Stewardship = z.infer<typeof stewardshipSchema>;

/** One object record as OmniCommsAI returns it from GET /custom-objects/instances. */
export const instanceSchema = <T extends z.ZodTypeAny>(data: T) =>
  z.object({
    id: z.string(),
    contact_id: z.string(),
    contact_name: z.string().nullable().optional(),
    data,
  });

export const REASON_KINDS = [
  "card_failed",
  "unthanked",
  "first_gift",
  "society_lapsed",
  "lapsed",
  "monthly_ended",
  "volunteer",
  // On a list a person built, with nothing else calling for a contact.
  "listed",
] as const;
export type ReasonKind = (typeof REASON_KINDS)[number];

export const ACTIONS = ["Call", "Card", "Visit", "Email"] as const;
export type Action = (typeof ACTIONS)[number];

/** Why a donor is worth a contact now. `ask` marks a reason that leads to asking for a gift. */
export interface Reason {
  kind: ReasonKind;
  text: string;
  score: number;
  action: Action;
  ask: boolean;
}

/** One row of a list: the donor, the strongest reason, and who should act. */
export interface RankedDonor {
  donor: Donor;
  reason: Reason;
  others: Reason[];
  owner: string;
  lastTouch?: Touch;
  /** The three most recent touches, newest first. */
  recentTouches?: Touch[];
  /** True when `recentTouches` are made-up examples, shown so the layout can be judged. */
  sampleTouches?: boolean;
  nextReachOut?: string;
  /** True for a row the demo's "simulate" button added. Never comes from the server. */
  simulated?: boolean;
}

export interface ListSummary {
  id: string;
  name: string;
  count: number;
}

export interface Overview {
  today: string;
  weekOf: string;
  source: "omnicommsai" | "sample files";
  week: RankedDonor[];
  lists: ListSummary[];
  customLists: Array<ListSummary & { savedToOmniComms: boolean }>;
  /** The next donors in line, just below this week's cut. */
  standby: RankedDonor[];
  kpis: import("./kpis").Kpis;
}

export interface DonorDetail {
  row: RankedDonor | null;
  donor: Donor;
  reasons: Reason[];
  owner: string;
  gifts: Gift[];
  touches: Touch[];
  stewardship: Stewardship | null;
  doNotSolicit: boolean;
  /** Every appeal, so a gift's code can be shown by name and the donor's pattern read. */
  appeals: import("./appeals").Appeal[];
  today: string;
  /** True when `touches` are made-up examples, shown so the layout can be judged. */
  sampleTouches?: boolean;
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-15");

/** What a person submits to log a contact with a donor. */
export const newTouchSchema = z.object({
  contact_type: z.string().min(1, "Choose what you did").max(60),
  outcome: z.string().min(1, "Choose how it went").max(120),
  note: z.string().max(1000).optional(),
  staff_role: z.string().max(60).optional(),
  next_reach_out: isoDate.or(z.literal("")).optional(),
});
export type NewTouch = z.infer<typeof newTouchSchema>;

/** What a person submits to change a donor's plan: the next date, or the draft and its status. */
export const planUpdateSchema = z
  .object({
    next_reach_out: isoDate.or(z.literal("")).optional(),
    draft_text: z.string().max(4000).optional(),
    draft_status: z.enum(["Needs review", "Approved"]).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to save" });
export type PlanUpdate = z.infer<typeof planUpdateSchema>;

export const loginSchema = z.object({ passcode: z.string() });
