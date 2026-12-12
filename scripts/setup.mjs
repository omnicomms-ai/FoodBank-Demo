#!/usr/bin/env node
// Apply a blueprint to an OmniCommsAI workspace: contact fields, object types, and the signal
// source records arrive through. Safe to rerun: anything that already exists is adopted.
//
//   node scripts/setup.mjs blueprint/mcfb.json [--dry-run]
import { api, listOf, loadBlueprint, loadSettings, readState, requireKey, saveSetting, writeState } from "./lib/ocai.mjs";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const blueprint = loadBlueprint(args.find((a) => !a.startsWith("--")));
const settings = loadSettings();
requireKey(settings);
const state = readState();
const failed = [];

console.log(`Blueprint: ${blueprint.name}${dryRun ? "  (dry run, nothing is written)" : ""}`);

// 1. Contact fields. The PUT replaces the whole list, so the workspace's own fields are kept.
{
  const current = (await api(settings, "GET", "/workspaces/custom-fields")).field_schema?.fields ?? [];
  const have = new Set(current.map((f) => f.key));
  const missing = (blueprint.contactFields ?? []).filter((f) => !have.has(f.key));
  if (missing.length === 0) console.log(`Contact fields: all ${blueprint.contactFields?.length ?? 0} present`);
  else {
    console.log(`Contact fields: adding ${missing.map((f) => f.key).join(", ")}`);
    if (!dryRun) {
      await api(settings, "PUT", "/workspaces/custom-fields", { body: { field_schema: { fields: [...current, ...missing] } } });
    }
  }
}

// 2. Object types. A type with an identifier holds many records per contact.
{
  const existing = listOf(await api(settings, "GET", "/custom-objects/templates", { query: { scope: "workspace" } }), "templates");
  state.templates ??= {};
  for (const object of blueprint.objects) {
    const found = existing.find((t) => t.slug === object.slug);
    if (found) {
      state.templates[object.slug] = found.id;
      const keyed = found.identifier_field ?? null;
      const wanted = object.identifierField ?? null;
      const note = keyed === wanted ? "" : `  WARNING: identifier is ${keyed ?? "none"}, blueprint wants ${wanted ?? "none"}`;
      console.log(`Object type ${object.slug}: exists${note}`);
      continue;
    }
    console.log(`Object type ${object.slug}: creating${object.identifierField ? ` (many per contact, keyed by ${object.identifierField})` : " (one per contact)"}`);
    if (dryRun) continue;
    try {
    const reply = await api(settings, "POST", "/custom-objects/templates", {
      body: {
        slug: object.slug,
        name: object.name,
        icon: object.icon,
        description: object.description,
        field_schema: {
          fields: object.fields.map((f) => ({ key: f.key, label: f.label, type: f.type, ...(f.required ? { required: true } : {}) })),
        },
        ...(object.identifierField ? { identifier_field: object.identifierField } : {}),
      },
    });
    state.templates[object.slug] = reply.template.id;
    } catch (err) {
      // One type failing must not stop the rest: report it and carry on, so a rerun finishes the job.
      failed.push(object.slug);
      console.log(`  FAILED: ${String(err.message).slice(0, 300)}`);
    }
  }
}

// 3. The signal source. Its key selects which source an event arrives through.
{
  // A source may only allow types that exist, so a type that failed above is added on the rerun.
  const slugs = blueprint.objects.map((o) => o.slug).filter((slug) => dryRun || state.templates[slug]);
  const sources = listOf(await api(settings, "GET", "/signals/sources"), "sources");
  let source = sources.find((s) => s.name === blueprint.source.name);
  if (source) {
    const allowed = source.allowedObjectSlugs ?? source.config?.allowedObjectSlugs ?? [];
    const missing = slugs.filter((s) => !allowed.includes(s));
    console.log(`Signal source ${blueprint.source.name}: exists${missing.length ? `, allowing ${missing.join(", ")}` : ""}`);
    if (missing.length && !dryRun) {
      await api(settings, "PATCH", `/signals/sources/${source.id}`, { body: { allowedObjectSlugs: [...allowed, ...missing] } });
    }
  } else {
    console.log(`Signal source ${blueprint.source.name}: registering`);
    if (!dryRun) {
      const reply = await api(settings, "POST", "/signals/sources", {
        body: { name: blueprint.source.name, displayName: blueprint.source.displayName, allowedObjectSlugs: slugs },
      });
      source = reply.source ?? reply.data ?? reply;
    }
  }
  const sourceKey = source?.connectionSecretKey ?? source?.secretKey;
  if (sourceKey) {
    saveSetting("OCAI_SIGNAL_SOURCE_KEY", sourceKey);
    state.sourceId = source.id;
    console.log("Signal source key saved to .dev.vars as OCAI_SIGNAL_SOURCE_KEY");
  } else if (!dryRun) {
    console.log("WARNING: the source's key was not in the reply. Copy it from Automations > Signal Sources into .dev.vars as OCAI_SIGNAL_SOURCE_KEY.");
  }
}

if (!dryRun) writeState(state);
if (failed.length) {
  console.log(`Setup finished with ${failed.length} object type(s) not created: ${failed.join(", ")}. Fix the cause and rerun; what exists is kept.`);
  process.exitCode = 1;
} else console.log("Setup done. Next: node scripts/ingest.mjs " + args.find((a) => !a.startsWith("--")));
