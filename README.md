# Donor Desk

**Team:** Foodbank Team
**Problem:** Donors to call
**Built at:** Houston Claude Code Impact Lab, December 12, 2026

## In one line

Donor Desk gives the food bank's part-time Donor Relations Coordinator one short list each week: which donors to reach, why, and what to do, by donor ID.

## Who it's for

The **Donor Relations Coordinator**, who works Tuesday to Thursday. Today the picture arrives in pieces: scheduled emails about large gifts, failed cards and new donors, plus lists pulled from Raiser's Edge by hand. Most gifts arrive between mid-October and Christmas, which is when there is the least time to decide who gets a call.

With Donor Desk the coordinator opens one page on Tuesday morning and sees about 22 donors, each with a one-line reason and an action. The Director of Development and the two Development Coordinators see their own donors on the same list, under "Owner".

The named owner of this tool would be the Donor Relations Coordinator. The Director of Development owns the rules it ranks by.

## What it does

It reads the Raiser's Edge export (donors, gifts, appeals, contact log) and ranks who is worth a call, card or visit this week. Each row says why: a monthly card failed, a gift has not been thanked, a first gift arrived this season, a giving-society donor has not renewed.

Three numbers sit above the list: calls made against calls planned, donors who need a contact before the moment passes, and how many of last year's donors have given again this year.

Click a row to see the donor's giving summary and recent touches, and to log what you did. A flame marks a donor who needs outreach now, icicles mark one gone cold, and a badge shows the donor's level.

The donor record answers five questions at the top: when they were last reached, why to reach out now, the suggested next touch, how to reach them, and who they are. A score card shows the points behind the priority, with giving frequency weighted most after urgency. Below that are every gift and every prior touch, the next reach-out date, a drafted message and enrichment notes. Staff can build their own lists from conditions on the donor record. Every list exports to a spreadsheet and prints as a call sheet.

## How to try it

You need Node 20 or later and pnpm. The UI is React with Tailwind; the API is a Hono Worker; types are zod schemas.

1. `pnpm install`
2. `pnpm dev`
3. Open http://localhost:8787 and sign in with the passcode `foodbank`.

With no OmniCommsAI key set, the page reads the sample files in `data/` directly and says so under the heading. To run it on OmniCommsAI:

1. Put the workspace's secret key in `.dev.vars` as `OCAI_API_KEY`.
2. `pnpm ocai:setup` creates the contact field, the object types and the signal source.
3. `pnpm ocai:ingest` loads the four export files.
4. `pnpm dev`

Run the rule tests with `pnpm test`.

## The rules, in plain words

A person can read and change these in `shared/rank.ts`. The team can make about 22 contacts a week, so the list stops there.

| Reason | Who | Action |
|---|---|---|
| Card failed | Monthly donors whose card failed. Urgent if the last good gift was within 120 days | Call |
| Thank-you owed | A gift of $100 or more not yet acknowledged | Card, or a call at $1,000 and up |
| Giving society, not renewed | In a giving society last year, no gift yet this fiscal year | Call, or a visit for the Director's donors |
| New donor | First gift since October 1, and no contact since | Card, or a call at $500 and up |
| Gave last year, not this year | Ranked by giving since 2024, higher if they gave in November or December last year | Call or card |
| Ended monthly giving | Ended by the donor | Call |
| Volunteers who give | 20 or more hours in the last year, and at least one gift | Card |

Three rules sit on top:

- **Do not solicit means do not ask.** Those donors can still be thanked, but never appear for a reason that leads to an ask.
- **Recently contacted donors are left alone** for 14 days, unless their card failed or a new gift arrived.
- **No more than six of any one reason** in a week, so the list stays varied.

## What's real and what's faked

**Works today:**

- The weekly list, six standing lists, the three summary tiles, the row detail and the donor record.
- The ranking rules, with tests.
- Logging a touch and setting a next reach-out date.
- Custom lists: a name and conditions on the donor record, with a live count before saving.
- CSV export and a printable call sheet, by donor ID.
- A demo OmniCommsAI workspace with the donors loaded as contacts and donor records, read live by the page.
- The scripts that model the data in OmniCommsAI and load it (`scripts/setup.mjs`, `scripts/ingest.mjs`). They work from `blueprint/mcfb.json` and are safe to rerun.
- Five additions to the OmniCommsAI backend, written and tested today: a batch door for signal ingestion; an identifier field on object types, so a donor can hold many gifts; dynamic-list rules on object fields; custom fields on list members; and workspace IDs taken from the API key on create.

**Faked or stubbed for the demo:**

- **Sign-in** is one shared passcode. The planned sign-in is single sign-on backed by OmniCommsAI.
- **The Raiser's Edge connection** is the export files. The scheduled pull from the Raiser's Edge API is planned, not built.
- **Click-to-call** is a greyed-out button.
- **Donor photos**: the export has none. People are shown with one of seven illustrated stand-in avatars, picked from the donor ID; they are not the donors. Organizations show a building mark.
- **The draft message** falls back to standard wording when no AI Teammate answers. The demo workspace has no AI Teammate yet, so today every draft is the standard wording.
- **Enrichment** is wired end to end (a button on the donor, and a weekday-morning run for the week's list) but needs an AI Teammate in the workspace, so it returns nothing in the demo. The names in the sample files are invented, so there is nothing real to find for them either.
- **The profile on the donor record.** Job, employment history, estimated net worth and social handles are invented from the donor ID and tagged "Sample" on the page. The score card's Capacity line rests on them and is tagged too. The other five lines (urgency, giving frequency, giving level, recency, connection) come from the export.
- **"Simulate new activity".** The weekly list checks OmniCommsAI every 30 seconds for real changes. The button plays three made-up events onto donors just below the cut so the change is visible in a demo. Those rows are tagged "Simulated" and are gone on reload.
- **Sample touches.** Until the contact log is loaded, the first row of the weekly list shows three made-up touches, labeled "Sample data, for layout only". They are never stored or counted. One constant in `worker/index.ts` turns them off.
- **In sample-file mode**, touches, dates and lists you add last only until the server restarts. On OmniCommsAI they are stored as records and dynamic lists.

**Data:** the four invented files the food bank provided, in `data/`: `p2_constituents.csv`, `p2_gifts.csv`, `p2_appeals.csv`, `p2_contact_log.csv`. No real donor is in them.

## How it works

OmniCommsAI is the base layer: it holds the data and the communications. The portal is a thin page on top that stores nothing about donors.

```
  TODAY (demo)                         PLANNED (automated)
  Raiser's Edge export files           Raiser's Edge API, read-only,
  constituents / gifts /               pulled on a schedule
  appeals / contact_log
          |                                     |
          +------------------+------------------+
                             v
        +------------------------------------------+
        |  OmniCommsAI SIGNAL INGESTION            |
        |  object payloads, 500 per request        |
        |  donor_record.updated   gift.recorded    |
        |  touch.logged           appeal.created   |
        +---------------------+--------------------+
                              v
 +==================================================================+
 |  OMNICOMMSAI  base layer                                         |
 |  Contact per donor ID                                            |
 |  Object records on each contact:                                 |
 |    Donor record (one)   Gift (many)   Touch (many)               |
 |    Stewardship plan (one): next reach-out, draft, notes          |
 |  Dynamic lists   AI Teammate   Message drafts   Follow-ups       |
 +================================+=================================+
                                  |  API, secret key held server-side
                                  v
        +------------------------------------------+
        |  Food bank portal (Cloudflare Worker)    |
        |  sign-in  ->  Donor Desk                 |
        |  ranking rules, no donor data stored     |
        +---------------------+--------------------+
                              v
        Staff act. Outputs: weekly list CSV, printed call sheet.
        Nothing writes back to Raiser's Edge.
```

- **`blueprint/mcfb.json`** describes how the food bank's data is modeled: which file becomes which object type, and which column becomes which field. The setup and ingest scripts work from any blueprint, so the same scripts can model another organization.
- **Each export row becomes a signal.** A gift row is a `gift.recorded` event carrying the gift's fields. Because the Gift type is keyed by `gift_id`, a new ID adds a record and a repeated ID updates it, so the load can be rerun safely.
- **The Worker** reads the records with a secret key, applies the rules in `shared/rank.ts`, and serves the page. Writes (a touch, a reach-out date, a draft) go back in as signals.
- **A list a person builds** is saved to OmniCommsAI as a dynamic list with one rule on the donor record, so the same list can drive a campaign there.
- **Checked at the edges.** Every record read from OmniCommsAI and every request to the Worker is validated against a zod schema in `shared/`.
- **Claude** built this with the team in Claude Code. In the tool, the draft message is written by the workspace's AI Teammate from the donor's ID and giving totals only, never a name, and a person approves it before using it.

## What the food bank would need to use this

- **The export.** The same Raiser's Edge query as the sample files, run weekly by Development staff. Monday afternoon or Tuesday morning fits a Tuesday-to-Thursday week.
- **An owner.** The Donor Relations Coordinator runs the list. The Director of Development decides the rules: the $100 thank-you floor, the 14 quiet days, the weekly count.
- **A decision on donor data.** The food bank's rules for donor data in AI are not settled. The ranking uses no AI at all, and the draft step sends only an ID and totals. Putting donor records into OmniCommsAI is a data decision for the food bank to make first.
- **A decision on enrichment.** The brief says not to look up real people or bring in outside data about individuals. The food bank's CEO approved outside lookups for this build on the day. Enrichment sends the donor's name, type and ZIP to the AI Teammate, so it should stay off for real donors until the food bank's data rules say otherwise.
- **Raiser's Edge stays the record.** A touch logged here is not in Raiser's Edge until a person enters it there. The touch log exports for that purpose.
- **A person checks everything.** Nothing is sent to a donor from this tool.

## What we'd build next

1. The scheduled, read-only pull from the Raiser's Edge API, so nobody runs the export.
2. Lists described in plain English, turned into conditions by the AI Teammate.
3. Single sign-on for staff, and calling from the page through the food bank's phone system.

## Team

- [Name], [what you did]
