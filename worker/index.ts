// The food bank's portal, as one Cloudflare Worker.
// It serves the Donor Desk UI and a thin API. It stores nothing about donors: every read and
// write goes to OmniCommsAI with a secret key that stays on this side of the browser.
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { LISTS, allRows, listRows, rankWeek, reasonsFor, ownerFor, recentOf, weekOf, usd, type RankInput } from "../shared/rank";
import { HOT_SCORE, computeKpis } from "../shared/kpis";
import { customListInputSchema, matches, type CustomList } from "../shared/custom-lists";
import type { z } from "zod";
import { loginSchema, newTouchSchema, planUpdateSchema, type Donor, type DonorDetail, type Overview, type RankedDonor, type Reason, type Touch } from "../shared/types";
import { newTouchRecord, sourceFor, type Env, type Source } from "./source";

const app = new Hono<{ Bindings: Env; Variables: { source: Source } }>();

/** Read and check a request body. A body that does not fit is refused with the first problem. */
async function readBody<S extends z.ZodTypeAny>(req: Request, schema: S): Promise<{ ok: true; data: z.infer<S> } | { ok: false; error: string }> {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, error: parsed.error.issues[0]?.message ?? "That request is not valid." };
}

// ── Sign-in ──────────────────────────────────────────────────────────────────
// A stand-in: one shared passcode and a signed cookie. The planned sign-in is single sign-on
// backed by OmniCommsAI user sessions; this module is the only part that changes when it lands.
const COOKIE = "dd_session";
const SESSION_HOURS = 12;
const passcodeOf = (env: Env) => env.PORTAL_PASSCODE || "foodbank";

async function sign(env: Env, value: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(`donor-desk:${passcodeOf(env)}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function signedIn(env: Env, cookie?: string): Promise<boolean> {
  const [expires, mac] = (cookie ?? "").split(".");
  if (!expires || !mac || Number(expires) < Date.now()) return false;
  return mac === (await sign(env, expires));
}

app.get("/api/session", async (c) =>
  c.json({ signedIn: await signedIn(c.env, getCookie(c, COOKIE)), source: sourceFor(c.env).label }),
);
app.post("/api/login", async (c) => {
  const body = await readBody(c.req.raw, loginSchema);
  if (!body.ok || body.data.passcode !== passcodeOf(c.env)) return c.json({ error: "That passcode is not right." }, 401);
  const expires = String(Date.now() + SESSION_HOURS * 3_600_000);
  setCookie(c, COOKIE, `${expires}.${await sign(c.env, expires)}`, {
    httpOnly: true, sameSite: "Lax", secure: new URL(c.req.url).protocol === "https:", path: "/", maxAge: SESSION_HOURS * 3600,
  });
  return c.json({ signedIn: true });
});
app.post("/api/logout", (c) => { deleteCookie(c, COOKIE, { path: "/" }); return c.json({ signedIn: false }); });

app.use("/api/*", async (c, next) => {
  if (!(await signedIn(c.env, getCookie(c, COOKIE)))) return c.json({ error: "Sign in first." }, 401);
  c.set("source", sourceFor(c.env));
  await next();
});

// ── Reads ────────────────────────────────────────────────────────────────────
/** Today's date at the food bank (Central time). */
const todayIso = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());

async function load(source: Source): Promise<RankInput> {
  const [donors, touches, unthanked, stewardship] = await Promise.all([
    source.donors(), source.touches(), source.unthankedGifts(), source.stewardship(),
  ]);
  return { donors, touches, unthanked, stewardship, today: todayIso() };
}

/**
 * SAMPLE TOUCHES, FOR LAYOUT ONLY. Until the contact log is loaded, the first row of this week's
 * list is given three made-up touches so the way touches render can be judged. They are marked
 * as samples in the reply and on the page, are never stored, and never count in a number.
 * Set this to false, or load the contact log, and they are gone.
 */
const SHOW_SAMPLE_TOUCHES = true;
function sampleTouchesFor(id: string, today: string): Touch[] {
  const ago = (days: number) => new Date(Date.parse(today) - days * 86_400_000).toISOString().slice(0, 10);
  return [
    { touch_id: "SAMPLE-5", donor_id: id, date: ago(19), staff_role: "Donor Relations", contact_type: "Phone call", outcome: "Left voicemail", note: "Asked for a call back about the card on file", logged_in: "Donor Desk" },
    { touch_id: "SAMPLE-4", donor_id: id, date: ago(26), staff_role: "Donor Relations", contact_type: "Text message", outcome: "Replied, call next week", logged_in: "Donor Desk" },
    { touch_id: "SAMPLE-3", donor_id: id, date: ago(47), staff_role: "Development Coordinator", contact_type: "Thank-you card", outcome: "Sent", logged_in: "Raiser's Edge" },
    { touch_id: "SAMPLE-2", donor_id: id, date: ago(88), staff_role: "Development Coordinator", contact_type: "Email", outcome: "Sent the fall impact report", logged_in: "Raiser's Edge" },
    { touch_id: "SAMPLE-1", donor_id: id, date: ago(131), staff_role: "Donor Relations", contact_type: "Warehouse tour", outcome: "Asked for a tour", note: "Came with two neighbors", logged_in: "Raiser's Edge" },
  ];
}
/** Whether samples apply: only while nobody on the weekly list has a real touch. */
const wantsSampleTouches = (week: RankedDonor[]) =>
  SHOW_SAMPLE_TOUCHES && week.length > 0 && !week.some((r) => (r.recentTouches?.length ?? 0) > 0);
function withSampleTouches(week: RankedDonor[], today: string): RankedDonor[] {
  if (!wantsSampleTouches(week)) return week;
  const samples = sampleTouchesFor(week[0].donor.data.donor_id, today);
  return [{ ...week[0], recentTouches: samples.slice(0, 3), lastTouch: samples[0], sampleTouches: true }, ...week.slice(1)];
}

const HOT_LIST_ID = "hot";

/** The rows of a list a person built: every donor meeting its conditions, with the best reason they have. */
function customListRows(input: RankInput, rows: RankedDonor[], list: CustomList): RankedDonor[] {
  const byId = new Map(rows.map((r) => [r.donor.data.donor_id, r]));
  return input.donors
    .filter((d) => matches(d, list.conditions))
    .map((donor) => {
      const ranked = byId.get(donor.data.donor_id);
      if (ranked) return ranked;
      const touches = recentOf(input.touches.filter((t) => t.donor_id === donor.data.donor_id));
      return {
        donor,
        reason: { kind: "listed" as const, text: "Matches this list. Nothing else calls for a contact right now", score: 0, action: "Card" as const, ask: false },
        others: [],
        owner: donor.data.assigned_to || "Donor Relations",
        lastTouch: touches[0],
        recentTouches: touches,
      };
    })
    .sort((a, b) => b.reason.score - a.reason.score || (b.donor.data.lifetime_giving ?? 0) - (a.donor.data.lifetime_giving ?? 0));
}

app.get("/api/overview", async (c) => {
  const source = c.get("source");
  const [input, custom] = await Promise.all([load(source), source.customLists()]);
  const rows = allRows(input);
  const week = rankWeek(input);
  const body: Overview = {
    today: input.today,
    weekOf: weekOf(input.today),
    source: source.label,
    week: withSampleTouches(week, input.today),
    // "Hot donors" is the same set the tile counts: every reason scoring at or above HOT_SCORE.
    lists: [
      { id: HOT_LIST_ID, name: "Hot donors", count: rows.filter((r) => r.reason.score >= HOT_SCORE).length },
      ...LISTS.map((l) => ({ id: l.id, name: l.name, count: listRows(rows, l.kinds).length })),
    ],
    customLists: custom.map((l) => ({ id: l.id, name: l.name, count: customListRows(input, rows, l).length, savedToOmniComms: l.savedToOmniComms })),
    // The strongest rows that did not make this week's cut, whatever kept them off it.
    standby: rows.filter((r) => !week.some((w) => w.donor.contactId === r.donor.contactId)).slice(0, 4),
    kpis: computeKpis(input, rows, week),
  };
  return c.json(body);
});

app.get("/api/lists/:id", async (c) => {
  const source = c.get("source");
  const id = c.req.param("id");
  const input = await load(source);
  const rows = allRows(input);
  if (id === HOT_LIST_ID) return c.json({ id, name: "Hot donors", rows: rows.filter((r) => r.reason.score >= HOT_SCORE) });
  const list = LISTS.find((l) => l.id === id);
  if (list) return c.json({ id: list.id, name: list.name, rows: listRows(rows, list.kinds) });
  const custom = (await source.customLists()).find((l) => l.id === id);
  if (!custom) return c.json({ error: "No such list." }, 404);
  return c.json({
    id: custom.id, name: custom.name, rows: customListRows(input, rows, custom), conditions: custom.conditions,
    savedToOmniComms: custom.savedToOmniComms, omniCommsCount: custom.omniCommsCount,
  });
});

/** How many donors a list would hold, before it is saved. */
app.post("/api/custom-lists/preview", async (c) => {
  const body = await readBody(c.req.raw, customListInputSchema.pick({ conditions: true }));
  if (!body.ok) return c.json({ error: body.error }, 400);
  const donors = await c.get("source").donors();
  return c.json({ count: donors.filter((d) => matches(d, body.data.conditions)).length });
});

app.post("/api/custom-lists", async (c) => {
  const body = await readBody(c.req.raw, customListInputSchema);
  if (!body.ok) return c.json({ error: body.error }, 400);
  const list = await c.get("source").saveCustomList(body.data);
  return c.json({ id: list.id, savedToOmniComms: list.savedToOmniComms });
});

async function findDonor(source: Source, donorId: string): Promise<Donor | undefined> {
  return (await source.donors()).find((d) => d.data.donor_id === donorId);
}

app.get("/api/donors/:id", async (c) => {
  const source = c.get("source");
  const input = await load(source);
  const donor = input.donors.find((d) => d.data.donor_id === c.req.param("id"));
  if (!donor) return c.json({ error: "No donor with that ID." }, 404);
  const id = donor.data.donor_id;
  let touches = input.touches.filter((t) => t.donor_id === id).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  // The same made-up touches the weekly list shows on its first row, so the two screens agree.
  const week = rankWeek(input);
  const sampleTouches = touches.length === 0 && wantsSampleTouches(week) && week[0].donor.data.donor_id === id;
  if (sampleTouches) touches = sampleTouchesFor(id, input.today);
  const doNotSolicit = donor.data.do_not_solicit === "yes";
  let reasons = reasonsFor(donor, { today: input.today, unthanked: input.unthanked.filter((g) => g.donor_id === id), touches });
  if (doNotSolicit) reasons = reasons.filter((r) => !r.ask);
  const gifts = (await source.giftsFor(id)).sort((a, b) => (b.gift_date ?? "").localeCompare(a.gift_date ?? ""));
  const body: DonorDetail = {
    row: allRows(input).find((r) => r.donor.data.donor_id === id) ?? null,
    donor,
    reasons,
    owner: reasons[0] ? ownerFor(donor, reasons[0]) : donor.data.assigned_to || "Donor Relations",
    gifts,
    touches,
    stewardship: input.stewardship.find((s) => s.donor_id === id) ?? null,
    doNotSolicit,
    appeals: await source.appeals(),
    today: input.today,
    ...(sampleTouches ? { sampleTouches: true } : {}),
  };
  return c.json(body);
});

// ── Writes: a person does each of these ──────────────────────────────────────
app.post("/api/donors/:id/touches", async (c) => {
  const source = c.get("source");
  const donor = await findDonor(source, c.req.param("id"));
  if (!donor) return c.json({ error: "No donor with that ID." }, 404);
  const body = await readBody(c.req.raw, newTouchSchema);
  if (!body.ok) return c.json({ error: body.error }, 400);
  const input = body.data;
  const touch = newTouchRecord(donor, input, todayIso());
  await source.logTouch(donor, touch);
  if (input.next_reach_out !== undefined) await source.savePlan(donor, { next_reach_out: input.next_reach_out });
  return c.json({ touch });
});

app.post("/api/donors/:id/plan", async (c) => {
  const source = c.get("source");
  const donor = await findDonor(source, c.req.param("id"));
  if (!donor) return c.json({ error: "No donor with that ID." }, 404);
  const body = await readBody(c.req.raw, planUpdateSchema);
  if (!body.ok) return c.json({ error: body.error }, 400);
  const { next_reach_out, draft_text, draft_status } = body.data;
  await source.savePlan(donor, {
    ...(next_reach_out !== undefined ? { next_reach_out } : {}),
    ...(draft_text !== undefined ? { draft_text, draft_updated: todayIso() } : {}),
    ...(draft_status !== undefined ? { draft_status } : {}),
  });
  return c.json({ saved: true });
});

/** A draft for a person to review. The AI Teammate is given the donor's ID and totals, never a name. */
app.post("/api/donors/:id/draft", async (c) => {
  const source = c.get("source");
  const input = await load(source);
  const donor = input.donors.find((d) => d.data.donor_id === c.req.param("id"));
  if (!donor) return c.json({ error: "No donor with that ID." }, 404);
  const d = donor.data;
  const touches = input.touches.filter((t) => t.donor_id === d.donor_id);
  let reasons = reasonsFor(donor, { today: input.today, unthanked: input.unthanked.filter((g) => g.donor_id === d.donor_id), touches });
  if (d.do_not_solicit === "yes") reasons = reasons.filter((r) => !r.ask);
  const reason = reasons[0];
  const form = reason?.action === "Call" ? "opening for a phone call" : reason?.action === "Email" ? "email" : "handwritten card note";
  const prompt = [
    `Write a short, warm ${form} (60 to 90 words) from the Montgomery County Food Bank to donor ${d.donor_id}, a ${d.constituent_type ?? "donor"}.`,
    `Reason for the contact: ${reason?.text ?? "a general thank-you"}.`,
    `Facts you may use: ${usd(d.lifetime_giving)} given over ${d.gift_count ?? 0} gifts since 2024` +
      ((d.volunteer_hours_12mo ?? 0) > 0 ? `; volunteered ${d.volunteer_hours_12mo} hours in the last 12 months` : "") + ".",
    reason?.ask && d.do_not_solicit !== "yes" ? "A gentle invitation to give again is fine." : "Do not ask for money.",
    "Do not invent facts. Write [Name] where the donor's name goes and sign as [Your name]. Reply with the message only.",
  ].join(" ");
  const fromTeammate = await source.askTeammate(prompt);
  const text = fromTeammate ?? templateDraft(reason, d.lifetime_giving, d.gift_count);
  await source.savePlan(donor, { draft_text: text, draft_status: "Needs review", draft_updated: input.today });
  return c.json({ text, writtenBy: fromTeammate ? "AI Teammate" : "template" });
});

/**
 * Enrichment: public facts that help someone prepare, gathered by the AI Teammate and kept on the
 * donor's stewardship plan with the date. The food bank's CEO approved outside lookups for this
 * build (2026-12-12); the brief's default is not to. A person reads the notes before using them.
 */
function enrichmentPrompt(donor: Donor): string {
  const d = donor.data;
  return [
    `Research one donor for a food bank's stewardship team: "${donor.name}", a ${d.constituent_type ?? "donor"} in ZIP ${d.zip ?? "unknown"} (record ${d.donor_id}).`,
    "List up to three facts from public sources that would help a staff member prepare a thank-you call or visit.",
    "For an organization: what it does, its community giving, who leads it. For a person: only professional or civic roles they have made public themselves.",
    "Give the source for each fact. If you cannot verify anything, reply exactly: Nothing verifiable found. Do not guess.",
  ].join(" ");
}
async function enrich(source: Source, donor: Donor, today: string): Promise<string | null> {
  const notes = await source.askTeammate(enrichmentPrompt(donor));
  if (notes) await source.savePlan(donor, { enrichment: notes, enriched_on: today });
  return notes;
}

app.post("/api/donors/:id/enrich", async (c) => {
  const source = c.get("source");
  const donor = await findDonor(source, c.req.param("id"));
  if (!donor) return c.json({ error: "No donor with that ID." }, 404);
  const notes = await enrich(source, donor, todayIso());
  if (!notes) return c.json({ error: "No AI Teammate answered. Add one to the workspace in OmniCommsAI, then try again." }, 409);
  return c.json({ enrichment: notes, enriched_on: todayIso() });
});

/** How old enrichment may get before the weekday run refreshes it. */
const ENRICH_AGAIN_AFTER_DAYS = 30;
const ENRICH_PER_RUN = 10;

/**
 * The weekday-morning run (see `triggers` in wrangler.jsonc): enrich the donors on this week's
 * list whose notes are missing or stale, a few at a time. OmniCommsAI has no recurring runs over
 * its API yet, so the portal's own timer starts them.
 */
async function scheduled(_event: ScheduledController, env: Env): Promise<void> {
  const source = sourceFor(env);
  const input = await load(source);
  const plans = new Map(input.stewardship.map((s) => [s.donor_id, s]));
  const stale = (id: string) => {
    const on = plans.get(id)?.enriched_on;
    return !on || (Date.parse(input.today) - Date.parse(on)) / 86_400_000 > ENRICH_AGAIN_AFTER_DAYS;
  };
  let done = 0;
  for (const row of rankWeek(input)) {
    if (done >= ENRICH_PER_RUN) break;
    if (!stale(row.donor.data.donor_id)) continue;
    if (!(await enrich(source, row.donor, input.today))) break; // no AI Teammate: stop, do not hammer
    done++;
  }
  console.log(`weekday enrichment: ${done} donor(s) updated`);
}

/**
 * A person approves the draft. It is saved as approved on the donor's plan, and the outreach is
 * logged as a touch so the donor's history and the list both show it. Nothing is sent from here.
 */
app.post("/api/donors/:id/draft/approve", async (c) => {
  const source = c.get("source");
  const body = await readBody(c.req.raw, planUpdateSchema);
  if (!body.ok || !body.data.draft_text) return c.json({ error: "There is no draft to approve." }, 400);
  const input = await load(source);
  const donor = input.donors.find((d) => d.data.donor_id === c.req.param("id"));
  if (!donor) return c.json({ error: "No donor with that ID." }, 404);
  const id = donor.data.donor_id;
  const reasons = reasonsFor(donor, { today: input.today, unthanked: input.unthanked.filter((g) => g.donor_id === id), touches: input.touches.filter((t) => t.donor_id === id) });
  const action = reasons[0]?.action ?? "Card";
  const type = action === "Call" ? "Phone call" : action === "Visit" ? "Meeting" : action === "Email" ? "Email" : "Thank-you card";
  await source.savePlan(donor, { draft_text: body.data.draft_text, draft_status: "Approved", draft_updated: input.today });
  const touch = newTouchRecord(donor, {
    contact_type: type,
    outcome: "Draft approved",
    note: body.data.draft_text.replace(/\s+/g, " ").slice(0, 140),
    staff_role: reasons[0] ? ownerFor(donor, reasons[0]) : "Donor Relations",
  }, input.today);
  await source.logTouch(donor, touch);
  return c.json({ touch });
});

/** The stand-in draft when no AI Teammate answers. */
function templateDraft(reason: Reason | undefined, lifetime?: number, gifts?: number): string {
  const thanks = `Your ${gifts ?? 0} gifts since 2024, ${usd(lifetime)} in all, have put food on tables across Montgomery County.`;
  switch (reason?.kind) {
    case "card_failed":
      return `Hello [Name], this is [Your name] at the Montgomery County Food Bank. Thank you for giving every month. Your last monthly gift did not go through, most likely an expired card. Could I help you update it? It takes about two minutes, and it keeps your support going through the holidays.`;
    case "unthanked":
    case "first_gift":
      return `Dear [Name], thank you for your gift to the Montgomery County Food Bank. ${thanks} We would love to show you the warehouse any time you are nearby. With gratitude, [Your name]`;
    case "volunteer":
      return `Dear [Name], you give your time and your money, and we notice both. ${thanks} Thank you for being part of this work. [Your name]`;
    default:
      return `Hello [Name], this is [Your name] at the Montgomery County Food Bank. ${thanks} I wanted to thank you in person and tell you what this season looks like for the families we serve. Do you have a few minutes?`;
  }
}

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: err.message || "Something went wrong reaching OmniCommsAI." }, 502);
});

export default { fetch: app.fetch, scheduled };
