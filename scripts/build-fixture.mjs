#!/usr/bin/env node
// Build worker/fixture.json from the sample files, shaped exactly like the records OmniCommsAI
// returns. The Worker uses it only when no OmniCommsAI key is set, so the UI can be run and
// tried from the export alone.
import { writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, readCsv, rowToData } from "./lib/ocai.mjs";

const blueprint = JSON.parse(readFileSync(join(ROOT, "blueprint/mcfb.json"), "utf8"));
const object = (slug) => blueprint.objects.find((o) => o.slug === slug);
const records = (slug) => { const o = object(slug); return readCsv(o.file).map((row, i) => rowToData(o, row, i)); };

const c = blueprint.contacts;
const names = new Map(readCsv(c.file).map((row) => [row[c.idColumn], row[c.nameColumn]]));
const donors = records("donor_record").map((data) => ({
  contactId: `sample-${data.donor_id}`,
  name: names.get(data.donor_id) ?? data.donor_id,
  avatarUrl: null,
  data,
}));

const fixture = { donors, gifts: records("gift"), touches: records("touch"), appeals: records("appeal") };
writeFileSync(join(ROOT, "worker/fixture.json"), JSON.stringify(fixture));
console.log(`fixture: ${donors.length} donors, ${fixture.gifts.length} gifts, ${fixture.touches.length} touches`);
