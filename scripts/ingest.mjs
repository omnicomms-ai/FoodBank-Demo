#!/usr/bin/env node
// Load a blueprint's export files into OmniCommsAI.
//   1. Donors become contacts, through the contact import.
//   2. Every row of every file becomes an object record on its contact, sent as signals through
//      the batch door (POST /signals/batch), 500 at a time.
// Safe to rerun: contacts are matched by address, and each signal carries an idempotency key
// built from the record's identifier and its content, so an unchanged row is recognised.
//
//   node scripts/ingest.mjs blueprint/mcfb.json [--only gift,touch] [--limit 50] [--skip-contacts] [--dry-run]
import {
  api, csvEscape, listOf, loadBlueprint, loadSettings, placeholderEmail, readCsv, readState,
  requireKey, rowToData, shortHash, sleep, writeState,
} from "./lib/ocai.mjs";

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const dryRun = flag("dry-run");
const only = option("only")?.split(",");
const limit = option("limit") ? Number(option("limit")) : Infinity;
const blueprint = loadBlueprint(args.find((a, i) => !a.startsWith("--") && !["--only", "--limit"].includes(args[i - 1])));
const settings = loadSettings();
if (!process.argv.includes("--dry-run")) requireKey(settings);
const state = readState();
const BATCH = 500;

const c = blueprint.contacts;
const donors = readCsv(c.file).slice(0, limit);
const org = blueprint.organizationContact;

// ── 1. Contacts ──────────────────────────────────────────────────────────────
if (!flag("skip-contacts")) {
  const lines = ["name,email,donor_id"];
  for (const row of donors) lines.push([row[c.nameColumn], placeholderEmail(blueprint, row[c.idColumn]), row[c.idColumn]].map(csvEscape).join(","));
  if (org) lines.push([org.name, org.email, ""].map(csvEscape).join(","));
  console.log(`Contacts: importing ${lines.length - 1} rows`);
  if (!dryRun) {
    const accepted = await api(settings, "POST", "/contacts/import", {
      body: {
        source: { kind: "inline", csvContent: lines.join("\n") + "\n" },
        columnMapping: { name: "name", email: "email", donor_id: "custom:donor_id" },
        leadSource: c.leadSource ?? "csv",
        consentSource: c.consentSource,
        sourceFilename: c.file.split("/").pop(),
      },
    });
    console.log(`  accepted, workflow ${accepted.workflowId ?? "(no id returned)"}`);
  }
}

// ── 2. Our contact id for every donor id ─────────────────────────────────────
// Signals name their contact by our id, so wait for the import and read the ids back.
const wanted = new Map(donors.map((row) => [placeholderEmail(blueprint, row[c.idColumn]), row[c.idColumn]]));
if (org) wanted.set(org.email, "__organization__");
const contactIdByDonor = new Map();
if (!dryRun) {
  for (let round = 1; round <= 40 && contactIdByDonor.size < wanted.size; round++) {
    for (let page = 1; ; page++) {
      const reply = await api(settings, "GET", "/crud/contact", {
        // A fixed order, or pages overlap and skip: unsorted paging missed 9 of 907 contacts.
        query: { page, limit: 100, "email[endswith]": `@${c.placeholderEmailDomain}`, sortField: "email", sortOrder: "asc" },
      });
      const rows = listOf(reply, "data");
      for (const contact of rows) {
        const donorId = wanted.get(String(contact.email ?? "").toLowerCase());
        if (donorId) contactIdByDonor.set(donorId, contact.id);
      }
      if (rows.length < 100) break;
    }
    if (contactIdByDonor.size >= wanted.size) break;
    console.log(`  ${contactIdByDonor.size} of ${wanted.size} contacts ready, waiting for the import`);
    await sleep(6000);
  }
  console.log(`Contacts: ${contactIdByDonor.size} of ${wanted.size} matched to an OmniCommsAI contact`);
  state.organizationContactId = contactIdByDonor.get("__organization__") ?? state.organizationContactId;
  writeState(state);
}

if (flag("contacts-only")) { console.log("Contacts only: stopping before records."); process.exit(0); }

// ── 3. Records, as signals ───────────────────────────────────────────────────
if (!settings.sourceKey && !dryRun) {
  console.error("OCAI_SIGNAL_SOURCE_KEY is empty. Run scripts/setup.mjs first.");
  process.exit(1);
}
// The batch door takes 500 events a request. Where it is not deployed yet (404), fall back to the
// single-event door: the same result, one request each, held to the per-caller write limit.
let batchDoor = true;
async function sendChunk(chunk) {
  const query = { connectionSecretKey: settings.sourceKey };
  if (batchDoor) {
    try {
      return await api(settings, "POST", "/signals/batch", { query, body: { events: chunk } });
    } catch (err) {
      if (err.status !== 404) throw err;
      batchDoor = false;
      console.log("  The batch door is not deployed here; sending one event per request (slow).");
    }
  }
  const results = [];
  for (const [n, event] of chunk.entries()) {
    try { results.push(await api(settings, "POST", "/signals", { query, body: event })); }
    catch (err) { results.push({ success: false, error: String(err.message).slice(0, 200) }); }
    if ((n + 1) % 50 === 0) console.log(`    ${n + 1} of ${chunk.length} in this chunk`);
  }
  return { results };
}

const totals = {};
for (const object of blueprint.objects) {
  if (!object.file || (only && !only.includes(object.slug))) continue;
  const rows = readCsv(object.file);
  const events = [];
  let noContact = 0;
  rows.forEach((row, index) => {
    const donorId = object.attachTo === "organization" ? "__organization__" : row[object.contactColumn];
    if (object.attachTo !== "organization" && limit !== Infinity && !wanted.has(placeholderEmail(blueprint, donorId))) return;
    const contactId = contactIdByDonor.get(donorId);
    if (!contactId && !dryRun) { noContact++; return; }
    const data = rowToData(object, row, index);
    const recordKey = object.identifierField ? data[object.identifierField] : donorId;
    const occurred = object.occurredAtColumn && /^\d{4}-\d{2}-\d{2}$/.test(row[object.occurredAtColumn] ?? "")
      ? `${row[object.occurredAtColumn]}T12:00:00.000Z` : undefined;
    events.push({
      idempotency_key: `${object.slug}:${recordKey}:${shortHash(data)}`,
      object_slug: object.slug,
      type: object.eventType ?? "updated",
      ...(occurred ? { occurred_at: occurred } : {}),
      subject_contact_id: contactId ?? null,
      data,
    });
  });

  const t = (totals[object.slug] = { sent: 0, recorded: 0, duplicates: 0, dropped: 0, failed: 0, noContact, reasons: {} });
  console.log(`${object.name}: ${events.length} records${noContact ? ` (${noContact} skipped, no contact)` : ""}`);
  if (dryRun) { if (events[0]) console.log("  sample:", JSON.stringify(events[0])); continue; }
  for (let i = 0; i < events.length; i += BATCH) {
    const chunk = events.slice(i, i + BATCH);
    const reply = await sendChunk(chunk);
    t.sent += chunk.length;
    for (const r of reply.results ?? []) {
      if (!r.success) t.failed++;
      else if (r.dropReason) { t.dropped++; t.reasons[r.dropReason] = (t.reasons[r.dropReason] ?? 0) + 1; }
      else if (r.duplicate) t.duplicates++;
      else t.recorded++;
    }
    console.log(`  ${Math.min(i + BATCH, events.length)} of ${events.length}`);
  }
}

console.log("\nDone.");
for (const [slug, t] of Object.entries(totals)) {
  if (dryRun) continue;
  console.log(`  ${slug}: ${t.recorded} recorded, ${t.duplicates} already there, ${t.dropped} dropped, ${t.failed} failed` +
    (t.dropped ? `  ${JSON.stringify(t.reasons)}` : ""));
}
