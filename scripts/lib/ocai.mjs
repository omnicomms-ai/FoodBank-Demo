// Shared helpers for the setup and ingest scripts: settings, the OmniCommsAI API client,
// CSV reading, and turning one export row into one object record as a blueprint describes it.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const VARS_FILE = join(ROOT, ".dev.vars");
const STATE_FILE = join(ROOT, "scripts/.import-state.json");

/** Settings from .dev.vars, with the process environment taking precedence. Never printed. */
export function loadSettings() {
  const fromFile = {};
  if (existsSync(VARS_FILE)) {
    for (const line of readFileSync(VARS_FILE, "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) fromFile[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
  const get = (k) => process.env[k] || fromFile[k] || "";
  return {
    base: (get("OCAI_API_BASE") || "https://api.omnicomms.ai/api/v1.0").replace(/\/$/, ""),
    key: get("OCAI_API_KEY"),
    sourceKey: get("OCAI_SIGNAL_SOURCE_KEY"),
  };
}

/** Write or replace one NAME=value line in .dev.vars (gitignored). */
export function saveSetting(name, value) {
  const lines = existsSync(VARS_FILE) ? readFileSync(VARS_FILE, "utf8").split("\n") : [];
  const at = lines.findIndex((l) => l.startsWith(`${name}=`));
  if (at >= 0) lines[at] = `${name}=${value}`;
  else lines.push(`${name}=${value}`);
  writeFileSync(VARS_FILE, lines.join("\n").replace(/\n*$/, "\n"));
}

export function readState() {
  return existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {};
}
export function writeState(state) {
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + "\n");
}

export function requireKey(settings) {
  if (!settings.key) {
    console.error("OCAI_API_KEY is empty. Put the test account's secret key in .dev.vars, then rerun.");
    process.exit(1);
  }
}

/**
 * Call the OmniCommsAI API with the secret key. Waits and retries on 429 (the per-caller limit)
 * and on a dropped connection; any other failure throws with the status and the body.
 */
export async function api(settings, method, path, { body, query } = {}) {
  const url = new URL(settings.base + path);
  for (const [k, v] of Object.entries(query ?? {})) {
    for (const one of Array.isArray(v) ? v : [v]) if (one !== undefined) url.searchParams.append(k, String(one));
  }
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${settings.key}`, ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      if (attempt >= 4) throw err;
      await sleep(1500 * attempt);
      continue;
    }
    if (res.status === 429 && attempt < 8) {
      const wait = Number(res.headers.get("Retry-After")) || 5 * attempt;
      console.log(`  rate limited, waiting ${wait}s`);
      await sleep(wait * 1000);
      continue;
    }
    const text = await res.text();
    let json;
    try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
    if (!res.ok) {
      const err = new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 600)}`);
      err.status = res.status;
      err.body = json;
      throw err;
    }
    return json;
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Read a CSV file into objects keyed by its header row. Handles quoted fields and embedded commas. */
export function readCsv(relativePath) {
  const text = readFileSync(join(ROOT, relativePath), "utf8").replace(/^﻿/, "");
  const rows = [];
  let field = "", row = [], quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  const [header, ...body] = rows;
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
}

export function csvEscape(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** The placeholder address a donor with no address on file is imported under. Never deliverable. */
export function placeholderEmail(blueprint, id) {
  return `${String(id).toLowerCase()}@${blueprint.contacts.placeholderEmailDomain}`;
}

/**
 * One export row -> the field values of one record, as the blueprint object describes.
 * Empty cells are left out (an absent field, not an empty one); numbers are parsed.
 */
export function rowToData(object, row, index) {
  const data = {};
  for (const f of object.fields) {
    let value;
    if (f.rowId) value = `${object.rowIdPrefix ?? object.slug}-${String(index + 1).padStart(5, "0")}`;
    else if (f.value !== undefined) value = f.value;
    else if (f.column) value = row[f.column];
    if (value === undefined || value === null || value === "") continue;
    if (f.type === "number") {
      const n = Number(value);
      if (!Number.isFinite(n)) continue;
      value = n;
    }
    data[f.key] = value;
  }
  return data;
}

export const shortHash = (value) => createHash("sha1").update(JSON.stringify(value)).digest("hex").slice(0, 12);

export function loadBlueprint(argPath) {
  if (!argPath) {
    console.error("Usage: node scripts/<script>.mjs <blueprint.json> [options]");
    process.exit(1);
  }
  return JSON.parse(readFileSync(resolve(ROOT, argPath), "utf8"));
}

/** Pull a list out of a reply whatever key it is filed under. */
export function listOf(reply, ...keys) {
  for (const k of [...keys, "data", "items", "results"]) if (Array.isArray(reply?.[k])) return reply[k];
  return Array.isArray(reply) ? reply : [];
}
