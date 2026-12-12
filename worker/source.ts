// Where the portal's data comes from. One interface, two sources:
//   - OmniCommsAI, the real one: object records read with a secret key that never leaves the Worker.
//   - The sample files, used only when no key is set, so the UI can be tried from an export alone.
import type { z } from "zod";
import {
  donorDataSchema, giftSchema, instanceSchema, stewardshipSchema, touchSchema,
  type Donor, type Gift, type NewTouch, type Stewardship, type Touch,
} from "../shared/types";
import { describe, normalize, type Condition, type CustomList, type CustomListInput } from "../shared/custom-lists";
import { appealSchema, type Appeal } from "../shared/appeals";
import fixture from "./fixture.json";

export interface Env {
  ASSETS: Fetcher;
  OCAI_API_BASE?: string;
  OCAI_API_KEY?: string;
  OCAI_SIGNAL_SOURCE_KEY?: string;
  PORTAL_PASSCODE?: string;
  DATA_SOURCE?: string;
}

export interface Source {
  label: "omnicommsai" | "sample files";
  donors(): Promise<Donor[]>;
  touches(): Promise<Touch[]>;
  unthankedGifts(): Promise<Gift[]>;
  stewardship(): Promise<Stewardship[]>;
  giftsFor(donorId: string): Promise<Gift[]>;
  appeals(): Promise<Appeal[]>;
  logTouch(donor: Donor, touch: Touch): Promise<void>;
  savePlan(donor: Donor, plan: Partial<Stewardship>): Promise<void>;
  /** Ask the workspace's AI Teammate to write something. Null when none is available. */
  askTeammate(prompt: string): Promise<string | null>;
  /** The lists people have built. */
  customLists(): Promise<CustomList[]>;
  saveCustomList(input: CustomListInput): Promise<CustomList>;
}

// Lists that OmniCommsAI does not hold: every list in sample-file mode, and any list it refused.
const sessionLists: CustomList[] = [];
function keepInSession(input: CustomListInput): CustomList {
  const list: CustomList = { id: `session-${Date.now().toString(36)}`, ...input, savedToOmniComms: false };
  sessionLists.push(list);
  return list;
}

// ── A small cache, so one page load is not hundreds of API calls ─────────────
const TTL_MS = 90_000;
const cache = new Map<string, { at: number; value: Promise<unknown> }>();
function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as Promise<T>;
  const value = load().catch((err) => { cache.delete(key); throw err; });
  cache.set(key, { at: Date.now(), value });
  return value;
}
const forget = (...prefixes: string[]) => {
  for (const key of [...cache.keys()]) if (prefixes.some((p) => key.startsWith(p))) cache.delete(key);
};

// ── OmniCommsAI ──────────────────────────────────────────────────────────────
/** The workspace has no object type of that slug. */
class MissingType extends Error {}

interface Instance<T> { id: string; contact_id: string; contact_name?: string | null; data: T }
interface RawPage { instances?: unknown[]; pagination?: { total?: number } }

class OmniCommsSource implements Source {
  label = "omnicommsai" as const;
  constructor(private env: Env) {}

  private async call(method: string, path: string, init: { query?: Record<string, string | string[]>; body?: unknown } = {}) {
    const url = new URL((this.env.OCAI_API_BASE ?? "https://api.omnicomms.ai/api/v1.0").replace(/\/$/, "") + path);
    for (const [k, v] of Object.entries(init.query ?? {})) for (const one of [v].flat()) url.searchParams.append(k, one);
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${this.env.OCAI_API_KEY}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
    if (res.status === 404 && path === "/custom-objects/instances") throw new MissingType();
    if (!res.ok) throw new Error(`OmniCommsAI ${method} ${path} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res;
  }

  /** Every record of one object type, optionally filtered, read page by page. */
  private async records<S extends z.ZodTypeAny>(slug: string, data: S, where: string[] = []): Promise<Array<Instance<z.infer<S>>>> {
    const shape = instanceSchema(data);
    const out: Array<Instance<z.infer<S>>> = [];
    let seen = 0;
    let refused = 0;
    for (let page = 1; page <= 50; page++) {
      let res: Response;
      try {
        res = await this.call("GET", "/custom-objects/instances", {
          query: { templateSlug: slug, limit: "200", page: String(page), ...(where.length ? { where } : {}) },
        });
      } catch (err) {
        // A type the workspace does not have yet holds no records. The page still works on the
        // types that exist; setup creates the rest.
        if (err instanceof MissingType) { console.warn(`OmniCommsAI has no '${slug}' object type yet`); return []; }
        throw err;
      }
      const body = (await res.json()) as RawPage;
      const rows = body.instances ?? [];
      seen += rows.length;
      // Each record is checked against its schema. One that does not fit is left out and counted,
      // so a malformed record cannot break the page or be shown as something it is not.
      for (const row of rows) {
        const parsed = shape.safeParse(row);
        if (parsed.success) out.push(parsed.data as Instance<z.infer<S>>);
        else refused++;
      }
      if (rows.length < 200 || seen >= (body.pagination?.total ?? Infinity)) break;
    }
    if (refused) console.warn(`OmniCommsAI returned ${refused} '${slug}' record(s) that do not match the schema; left out`);
    return out;
  }

  donors() {
    return cached("donors", async () =>
      (await this.records("donor_record", donorDataSchema)).map((i) => ({
        contactId: i.contact_id,
        name: i.contact_name || i.data.donor_id,
        avatarUrl: null,
        data: i.data,
      })),
    );
  }
  touches() {
    return cached("touches", async () => (await this.records("touch", touchSchema)).map((i) => i.data));
  }
  unthankedGifts() {
    return cached("gifts:unthanked", async () => (await this.records("gift", giftSchema, ["acknowledged:eq:no"])).map((i) => i.data));
  }
  stewardship() {
    return cached("plans", async () => (await this.records("stewardship", stewardshipSchema)).map((i) => i.data));
  }
  giftsFor(donorId: string) {
    return cached(`gifts:${donorId}`, async () => (await this.records("gift", giftSchema, [`donor_id:eq:${donorId}`])).map((i) => i.data));
  }

  appeals() {
    return cached("appeals", async () => (await this.records("appeal", appealSchema)).map((i) => i.data));
  }

  /** Writes go in the way the import does: as a signal, through the registered source. */
  private async signal(slug: string, type: string, contactId: string, key: string, data: object) {
    if (!this.env.OCAI_SIGNAL_SOURCE_KEY) throw new Error("OCAI_SIGNAL_SOURCE_KEY is not set. Run scripts/setup.mjs.");
    const res = await this.call("POST", "/signals", {
      query: { connectionSecretKey: this.env.OCAI_SIGNAL_SOURCE_KEY },
      body: { idempotency_key: key, object_slug: slug, type, occurred_at: new Date().toISOString(), subject_contact_id: contactId, data },
    });
    const reply = (await res.json()) as { dropReason?: string | null };
    if (reply.dropReason) throw new Error(`OmniCommsAI recorded the ${slug} but did not store it: ${reply.dropReason}`);
  }
  async logTouch(donor: Donor, touch: Touch) {
    await this.signal("touch", "logged", donor.contactId, `touch:${touch.touch_id}`, touch);
    forget("touches");
  }
  async savePlan(donor: Donor, plan: Partial<Stewardship>) {
    const data = { donor_id: donor.data.donor_id, ...plan };
    await this.signal("stewardship", "updated", donor.contactId, `stewardship:${donor.data.donor_id}:${Date.now()}`, data);
    forget("plans");
  }

  /** Lists live in OmniCommsAI as dynamic lists with one rule on the `donor_record` object. */
  customLists() {
    return cached("lists", async () => {
      const reply = (await (await this.call("GET", "/contacts/lists", { query: { list_type: "smart", limit: "100" } })).json()) as { lists?: Array<{ id: string; name: string }> };
      const out: CustomList[] = [];
      for (const summary of reply.lists ?? []) {
        const detail = (await (await this.call("GET", `/contacts/lists/${summary.id}`, { query: { limit: "1" } })).json()) as {
          list?: { rules?: unknown }; pagination?: { total?: number };
        };
        const stored = detail.list?.rules as { rules?: unknown[] } | unknown[] | undefined;
        const rules = (Array.isArray(stored) ? stored : stored?.rules ?? []) as Array<{ field?: string; object?: string; where?: Condition[] }>;
        const rule = rules.find((r) => r?.field === "custom_object" && r.object === "donor_record");
        if (!rule) continue; // a list built in OmniCommsAI on something else: not one of ours to show
        out.push({ id: summary.id, name: summary.name, conditions: rule.where ?? [], savedToOmniComms: true, omniCommsCount: detail.pagination?.total });
      }
      return [...out, ...sessionLists];
    });
  }
  async saveCustomList(input: CustomListInput): Promise<CustomList> {
    try {
      const res = await this.call("POST", "/contacts/lists", {
        body: {
          name: input.name,
          description: `Built in Donor Desk: ${describe(input.conditions)}`.slice(0, 1000),
          list_type: "smart",
          rules: { rule_group: "all", rules: [{ field: "custom_object", object: "donor_record", operator: "has", where: input.conditions.map(normalize) }] },
        },
      });
      const reply = (await res.json()) as { list: { id: string } };
      forget("lists");
      return { id: reply.list.id, ...input, savedToOmniComms: true };
    } catch (err) {
      // OmniCommsAI refused it (an older backend has no rule on object fields). Keep it for this
      // session so the person's work is not lost, and say plainly that it is not saved there.
      console.error("OmniCommsAI did not save the list", err);
      forget("lists");
      return keepInSession(input);
    }
  }

  async askTeammate(prompt: string): Promise<string | null> {
    try {
      const list = (await (await this.call("GET", "/ai-employees", { query: { status: "active" } })).json()) as { data?: Array<{ id: string }> };
      const agentId = list.data?.[0]?.id;
      if (!agentId) return null;
      const res = await this.call("POST", `/agui/agent/${agentId}/run`, {
        body: { messages: [{ id: crypto.randomUUID(), role: "user", content: prompt }] },
      });
      // The reply is a stream of AG-UI events. The text arrives as deltas; a snapshot, when
      // sent, carries the finished message.
      let text = "";
      let snapshot = "";
      for (const line of (await res.text()).split("\n")) {
        if (!line.startsWith("data:")) continue;
        try {
          const event = JSON.parse(line.slice(5)) as { type?: string; delta?: string; messages?: Array<{ role?: string; content?: unknown }> };
          if (event.type === "TEXT_MESSAGE_CONTENT" && event.delta) text += event.delta;
          if (event.type === "MESSAGES_SNAPSHOT") {
            const last = [...(event.messages ?? [])].reverse().find((m) => m.role === "assistant" && typeof m.content === "string");
            if (last) snapshot = last.content as string;
          }
        } catch { /* a keep-alive or partial line */ }
      }
      return (text || snapshot).trim() || null;
    } catch (err) {
      console.error("AI Teammate run failed", err);
      return null;
    }
  }
}

// ── The sample files ─────────────────────────────────────────────────────────
// Touches and plans added here live only as long as the Worker does.
const sample = fixture as unknown as { donors: Donor[]; gifts: Gift[]; touches: Touch[]; appeals?: Appeal[] };
const addedTouches: Touch[] = [];
const plans = new Map<string, Stewardship>();

class SampleSource implements Source {
  label = "sample files" as const;
  async donors() { return sample.donors; }
  async touches() { return [...sample.touches, ...addedTouches]; }
  async unthankedGifts() { return sample.gifts.filter((g) => g.acknowledged === "no"); }
  async stewardship() { return [...plans.values()]; }
  async giftsFor(donorId: string) { return sample.gifts.filter((g) => g.donor_id === donorId); }
  async appeals() { return sample.appeals ?? []; }
  async logTouch(_donor: Donor, touch: Touch) { addedTouches.push(touch); }
  async savePlan(donor: Donor, plan: Partial<Stewardship>) {
    const id = donor.data.donor_id;
    plans.set(id, { ...(plans.get(id) ?? { donor_id: id }), ...plan });
  }
  async askTeammate() { return null; }
  async customLists() { return sessionLists; }
  async saveCustomList(input: CustomListInput) { return keepInSession(input); }
}

/**
 * Which data the portal reads. OmniCommsAI when a key is set; the sample files otherwise.
 * Set DATA_SOURCE=sample to use the sample files even with a key (remove it to go back).
 */
export function sourceFor(env: Env): Source {
  return env.OCAI_API_KEY && env.DATA_SOURCE !== "sample" ? new OmniCommsSource(env) : new SampleSource();
}

export function newTouchRecord(donor: Donor, input: NewTouch, today: string): Touch {
  return {
    touch_id: `DD-${Date.now().toString(36).toUpperCase()}`,
    donor_id: donor.data.donor_id,
    date: today,
    staff_role: input.staff_role || "Donor Relations",
    contact_type: input.contact_type,
    outcome: input.outcome,
    ...(input.note ? { note: input.note } : {}),
    logged_in: "Donor Desk",
  };
}
