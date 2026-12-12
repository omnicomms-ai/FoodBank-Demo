// Appeals: where a gift came from. Each gift carries the code of the ask it answered; the appeals
// list says what each code means. Read together they show a donor's pattern, in a sentence.
import { z } from "zod";
import { shortDate, usd } from "./rank";
import type { Gift } from "./types";

/** The `appeal` object: one fundraising ask and the code printed on its reply slips. */
export const appealSchema = z.object({
  appeal_code: z.string().min(1),
  appeal_name: z.string().optional(),
  channel: z.string().optional(),
  starts: z.string().optional(),
  fiscal_year: z.string().optional(),
});
export type Appeal = z.infer<typeof appealSchema>;

/** "26HOL-DM" is the 2026 edition of the "HOL-DM" appeal. Codes with no year stand all year. */
const familyOf = (code: string) => code.match(/^\d{2}(.+)$/)?.[1] ?? null;
const yearOf = (appeal: Appeal) => appeal.starts?.slice(0, 4) ?? "";
const nameOf = (appeal: Appeal) => appeal.appeal_name ?? appeal.appeal_code;

/** The appeal's name for a code, for showing on a gift. */
export function appealLabel(code: string | undefined, appeals: Appeal[]): { name: string; channel?: string } {
  const appeal = appeals.find((a) => a.appeal_code === code);
  return appeal ? { name: nameOf(appeal), channel: appeal.channel } : { name: code ?? "" };
}

/**
 * What a donor's gifts say about how to ask them, as up to three sentences.
 *
 *  - A gap: they answered an earlier edition of an appeal and not the latest one.
 *  - A habit: most of their gifts arrive one way (events, direct mail, email, monthly).
 */
export function appealInsights(gifts: Gift[], appeals: Appeal[], today: string): string[] {
  const byCode = new Map(appeals.map((a) => [a.appeal_code, a]));
  const answered = gifts.map((g) => ({ gift: g, appeal: byCode.get(g.appeal_code ?? "") })).filter((x): x is { gift: Gift; appeal: Appeal } => !!x.appeal);
  const out: string[] = [];

  // Gaps, most recent appeal first.
  const families = new Map<string, Appeal[]>();
  for (const a of appeals) {
    const family = familyOf(a.appeal_code);
    if (family) (families.get(family) ?? families.set(family, []).get(family)!).push(a);
  }
  const gaps: Array<{ at: string; text: string }> = [];
  for (const editions of families.values()) {
    editions.sort((a, b) => (a.starts ?? "").localeCompare(b.starts ?? ""));
    const latest = editions[editions.length - 1];
    const gaveTo = (a: Appeal) => answered.filter((x) => x.appeal.appeal_code === a.appeal_code);
    if (editions.length < 2 || gaveTo(latest).length > 0) continue;
    const earlier = [...editions].reverse().find((a) => a !== latest && gaveTo(a).length > 0);
    if (!earlier) continue;
    const amount = gaveTo(earlier).reduce((sum, x) => sum + (x.gift.amount ?? 0), 0);
    const sent = (latest.starts ?? "") <= today;
    gaps.push({
      at: latest.starts ?? "",
      text:
        `Gave ${usd(amount)} to the ${yearOf(earlier)} ${nameOf(earlier)}. ` +
        (sent ? `The ${yearOf(latest)} one went out ${shortDate(latest.starts)}, and no gift has come back yet.` : `The ${yearOf(latest)} one goes out ${shortDate(latest.starts, true)}.`),
    });
  }
  out.push(...gaps.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 2).map((g) => g.text));

  // The habit: one channel carrying most of their gifts.
  const counted = answered.filter((x) => x.appeal.channel && x.appeal.channel !== "Any");
  const byChannel = new Map<string, Array<{ gift: Gift; appeal: Appeal }>>();
  for (const x of counted) (byChannel.get(x.appeal.channel!) ?? byChannel.set(x.appeal.channel!, []).get(x.appeal.channel!)!).push(x);
  const [channel, hits] = [...byChannel.entries()].sort((a, b) => b[1].length - a[1].length)[0] ?? [];
  if (channel && hits && counted.length >= 2 && hits.length / counted.length >= 0.75) {
    const share = `${hits.length} of ${counted.length} gifts`;
    if (channel === "Event") {
      const events = [...new Set(hits.map((x) => `${nameOf(x.appeal)} ${yearOf(x.appeal)}`))].slice(0, 3).join(", ");
      out.push(`Gives through events (${events}): ${share}. A mailed ask is unlikely to land, so invite them.`);
    } else if (channel === "Direct mail") out.push(`Responds to mail: ${share} answered a mailed appeal.`);
    else if (channel === "Email") out.push(`Responds to email: ${share} answered an email appeal.`);
    else if (channel === "Online recurring") out.push(`Gives monthly online: ${share}. Ask them to raise the monthly amount, not for a one-time gift.`);
    else out.push(`Most gifts come through ${channel.toLowerCase()}: ${share}.`);
  }
  return out.slice(0, 3);
}
