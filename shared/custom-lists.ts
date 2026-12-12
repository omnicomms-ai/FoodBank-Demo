// Lists a person builds themselves: a name and a few conditions on the donor record.
// Saved to OmniCommsAI as a dynamic (smart) list with a rule on the `donor_record` object, so the
// same list can drive a campaign there. The portal evaluates the same conditions the same way.
import { z } from "zod";
import type { Donor, DonorData } from "./types";

export const CONDITION_OPERATORS = ["eq", "neq", "contains", "starts_with", "gt", "lt", "is_null", "is_not_null"] as const;
export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

export const OPERATOR_LABEL: Record<ConditionOperator, string> = {
  eq: "is",
  neq: "is not",
  contains: "contains",
  starts_with: "starts with",
  gt: "is more than",
  lt: "is less than",
  is_null: "is empty",
  is_not_null: "has a value",
};

/** The donor record fields a list can be built on, in the words staff use. */
export const LIST_FIELDS: Array<{ key: keyof DonorData; label: string; kind: "text" | "number" | "date" | "choice"; choices?: string[] }> = [
  { key: "constituent_type", label: "Donor type", kind: "choice", choices: ["Individual", "Household", "Business", "Foundation", "Faith or civic group"] },
  { key: "zip", label: "ZIP", kind: "text" },
  { key: "assigned_to", label: "Assigned to", kind: "choice", choices: ["Donor Relations", "Development Director"] },
  { key: "do_not_solicit", label: "Do not solicit", kind: "choice", choices: ["yes", "no"] },
  { key: "has_phone", label: "Phone on file", kind: "choice", choices: ["yes", "no"] },
  { key: "has_email", label: "Email on file", kind: "choice", choices: ["yes", "no"] },
  { key: "lifetime_giving", label: "Giving since 2024", kind: "number" },
  { key: "largest_gift", label: "Largest gift", kind: "number" },
  { key: "last_gift_amount", label: "Last gift amount", kind: "number" },
  { key: "gift_count", label: "Number of gifts", kind: "number" },
  { key: "last_gift_date", label: "Last gift date", kind: "date" },
  { key: "first_gift_date", label: "First gift date", kind: "date" },
  { key: "first_gift_channel", label: "First gift channel", kind: "text" },
  { key: "gave_fy25", label: "Gave FY25", kind: "choice", choices: ["yes", "no"] },
  { key: "gave_fy26", label: "Gave FY26", kind: "choice", choices: ["yes", "no"] },
  { key: "gave_fy27", label: "Gave FY27 so far", kind: "choice", choices: ["yes", "no"] },
  { key: "monthly_status", label: "Monthly giving", kind: "choice", choices: ["Active", "Ended by donor", "Card failed"] },
  { key: "monthly_amount", label: "Monthly amount", kind: "number" },
  { key: "giving_society_fy26", label: "Giving society FY26", kind: "choice", choices: ["Tier 1", "Tier 2", "Tier 3"] },
  { key: "volunteer_hours_12mo", label: "Volunteer hours, 12 months", kind: "number" },
  { key: "events_attended", label: "Events attended", kind: "text" },
];
const FIELD_KEYS = LIST_FIELDS.map((f) => f.key) as [string, ...string[]];

export const conditionSchema = z.object({
  field: z.enum(FIELD_KEYS),
  operator: z.enum(CONDITION_OPERATORS),
  value: z.union([z.string().max(120), z.number()]).optional(),
});
export type Condition = z.infer<typeof conditionSchema>;

export const customListInputSchema = z.object({
  name: z.string().trim().min(1, "Give the list a name").max(80),
  conditions: z.array(conditionSchema).min(1, "Add at least one condition").max(10),
});
export type CustomListInput = z.infer<typeof customListInputSchema>;

export interface CustomList extends CustomListInput {
  id: string;
  /** Whether OmniCommsAI holds this as a dynamic list. False means it lives only in this session. */
  savedToOmniComms: boolean;
  /** How many contacts OmniCommsAI's own evaluation of the list returns, when it is saved there. */
  omniCommsCount?: number;
}

/** A condition as OmniCommsAI's list engine takes it: numbers for number fields, text otherwise. */
export function normalize(condition: Condition): Condition {
  const field = LIST_FIELDS.find((f) => f.key === condition.field);
  if (condition.operator === "is_null" || condition.operator === "is_not_null") return { field: condition.field, operator: condition.operator };
  if (field?.kind === "number" && condition.value !== undefined && condition.value !== "") {
    const n = Number(condition.value);
    if (Number.isFinite(n)) return { ...condition, value: n };
  }
  return { ...condition, value: String(condition.value ?? "") };
}

/**
 * Whether a donor meets every condition. Mirrors the OmniCommsAI list engine: a field is compared
 * as text, except that more than, less than, is and is not against a number compare numerically.
 */
export function matches(donor: Donor, conditions: Condition[]): boolean {
  return conditions.map(normalize).every((c) => {
    const raw = (donor.data as Record<string, unknown>)[c.field];
    const present = raw !== undefined && raw !== null && raw !== "";
    if (c.operator === "is_null") return !present;
    if (c.operator === "is_not_null") return present;
    if (!present) return false;
    if (typeof c.value === "number") {
      const n = Number(raw);
      if (!Number.isFinite(n)) return false;
      return c.operator === "gt" ? n > c.value : c.operator === "lt" ? n < c.value : c.operator === "eq" ? n === c.value : c.operator === "neq" ? n !== c.value : false;
    }
    const text = String(raw);
    const value = String(c.value ?? "");
    switch (c.operator) {
      case "eq": return text === value;
      case "neq": return text !== value;
      case "contains": return text.toLowerCase().includes(value.toLowerCase());
      case "starts_with": return text.toLowerCase().startsWith(value.toLowerCase());
      case "gt": return text > value;
      case "lt": return text < value;
      default: return false;
    }
  });
}

/** The conditions as a sentence, e.g. "Donor type is Business and Giving since 2024 is more than 1000". */
export function describe(conditions: Condition[]): string {
  return conditions
    .map((c) => {
      const label = LIST_FIELDS.find((f) => f.key === c.field)?.label ?? c.field;
      const needsValue = c.operator !== "is_null" && c.operator !== "is_not_null";
      return `${label} ${OPERATOR_LABEL[c.operator]}${needsValue ? ` ${c.value}` : ""}`;
    })
    .join(" and ");
}
