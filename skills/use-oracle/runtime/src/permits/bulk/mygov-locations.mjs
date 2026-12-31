import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { createBulkClient, politeFetch, sha256 } from "./polite-fetch.mjs";

/**
 * Collect every permit project of a MyGov (public.mygov.us) tenant for a list
 * of parcel situs addresses, through the tenant's public lookup page (no
 * login): a GET of `/<tenant>/lookup` opens the anonymous session, then
 *
 *   1. POST `/<tenant>/getLookupResults` (`address_search=<street name>`)
 *      finds the tenant's locations on a street; a street whose answer is at
 *      the lookup's cap (`lookupCap` rows) is looked up again per address
 *      (`<house number> <street name>`);
 *   2. a location whose address starts with the parcel's house number and
 *      contains its street name is matched to that address;
 *   3. POST `/oac/home/getLocationModuleProjects` (`module=pi`,
 *      `location_id=<id>`) returns the location's permit projects, once per
 *      location.
 *
 * MyGov offers no list of all permits, so coverage follows the address list:
 * pass the county's situs addresses for the tenant's jurisdiction. Writes
 * `projects/<location id>.json` byte for byte, a receipt line per project
 * request to `receipts.ndjson`, a line per lookup to `lookups.ndjson` (query,
 * result count, matched location ids, body digest) and `DONE.json` at the end.
 * Resumes from `lookups.ndjson` and the project files.
 */
export const MYGOV_BASE_URL = "https://public.mygov.us";
/** Rows the lookup returns at most; a street at the cap is looked up per address. */
export const MYGOV_LOOKUP_CAP = 100;

const DIRECTIONS = new Set(["N", "S", "E", "W", "NE", "NW", "SE", "SW"]);
const SUFFIXES = new Set(
  "ST AVE AV DR RD LN CT CIR BLVD PKWY WAY TR TRL PL HWY FWY LOOP PT TER CV XING RUN PATH SQ ROW BND PASS VW HL HLS PK ALY CRES WALK EXPY TERR TRCE TRAIL LANE DRIVE ROAD STREET AVENUE COURT PLACE CIRCLE PKY BLV BV CR CI TL WY HTS PLZ FRWY".split(
    " ",
  ),
);

/** The street name a lookup searches by: leading directions and trailing suffixes/directions dropped. */
export function mygovStreetCore(street) {
  const tokens = String(street).trim().toUpperCase().split(/\s+/).filter(Boolean);
  while (tokens.length > 0 && DIRECTIONS.has(tokens[0])) tokens.shift();
  while (tokens.length > 1 && (SUFFIXES.has(tokens.at(-1)) || DIRECTIONS.has(tokens.at(-1)))) tokens.pop();
  return tokens.join(" ");
}

/** `{number, core}` of a situs address line (`"4711 ANTEBELLUM LN"`), or null without a house number. */
export function parseSitusAddress(line) {
  const match = /^(\d+)[A-Z]?\s+(.+)$/i.exec(String(line).trim());
  if (!match) return null;
  const core = mygovStreetCore(match[2]);
  return core ? { number: match[1], core } : null;
}

/** Locations of a lookup answer that are this address: same house number, street name contained. */
export function matchMygovLocations(locations, { number, core }) {
  return (locations ?? []).filter((location) => {
    const address = String(location?.address ?? "").toUpperCase();
    return address.startsWith(`${number} `) && address.includes(core);
  });
}

async function readLines(filePath) {
  try {
    return (await readFile(filePath, "utf8")).split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

async function exists(filePath) {
  try {
    await readFile(filePath);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

const FORM = { "content-type": "application/x-www-form-urlencoded; charset=UTF-8", "x-requested-with": "XMLHttpRequest" };

export async function fetchMygovLocations({
  tenant,
  addresses,
  outDir,
  baseUrl = MYGOV_BASE_URL,
  lookupCap = MYGOV_LOOKUP_CAP,
  minimumDelayMs = 1000,
  fetchImpl,
  client,
  sleep,
  clock = Date.now,
  log = () => {},
}) {
  if (!/^[a-z0-9_]+$/i.test(String(tenant))) throw new Error(`Invalid MyGov tenant "${tenant}"`);
  const root = String(baseUrl).replace(/\/+$/, "");
  await mkdir(path.join(outDir, "projects"), { recursive: true });
  const http = createBulkClient({ minimumDelayMs, fetchImpl, client });
  const options = sleep ? { sleep } : {};
  const lookupUrl = `${root}/${tenant}/getLookupResults`;
  const projectsUrl = `${root}/oac/home/getLocationModuleProjects`;

  const doneQueries = new Set((await readLines(path.join(outDir, "lookups.ndjson"))).map((line) => line.address));
  const fetchedLocations = new Set(
    (await readLines(path.join(outDir, "receipts.ndjson"))).map((line) => String(line.locationId)),
  );
  let session = false;
  const open = async () => {
    if (session) return;
    await politeFetch(http, `${root}/${tenant}/lookup`, { method: "GET" }, options);
    session = true;
  };
  const post = async (url, form) => {
    await open();
    const body = new URLSearchParams(form).toString();
    const { response, buffer } = await politeFetch(http, url, { method: "POST", body, headers: FORM }, options);
    if (!response.ok) throw new Error(`MyGov ${url} failed (HTTP ${response.status})`);
    return { body, buffer, json: JSON.parse(buffer.toString("utf8") || "null") };
  };
  const lookup = async (query) => {
    const answer = await post(lookupUrl, { address_search: query });
    return { ...answer, locations: Array.isArray(answer.json) ? answer.json : [] };
  };
  const stats = { addresses: 0, lookups: 0, locations: 0, projects: 0, skipped: 0 };

  const fetchProjects = async (location) => {
    const locationId = String(location.location_id);
    if (fetchedLocations.has(locationId)) return locationId;
    fetchedLocations.add(locationId);
    const file = path.join("projects", `${locationId.replace(/[^0-9A-Za-z_-]/g, "_")}.json`);
    if (!(await exists(path.join(outDir, file)))) {
      const { body, buffer, json } = await post(projectsUrl, { module: "pi", location_id: locationId });
      await writeFile(path.join(outDir, file), buffer);
      const projects = Array.isArray(json?.projects) ? json.projects.length : 0;
      await appendFile(
        path.join(outDir, "receipts.ndjson"),
        `${JSON.stringify({
          method: "POST",
          url: projectsUrl,
          body,
          locationId,
          locationAddress: location.address ?? null,
          fetchedAt: new Date(clock()).toISOString(),
          bytes: buffer.length,
          sha256: sha256(buffer),
          projects,
          file,
        })}\n`,
      );
      stats.locations += 1;
      stats.projects += projects;
    }
    return locationId;
  };
  const record = async (address, query, answer, matched) => {
    await appendFile(
      path.join(outDir, "lookups.ndjson"),
      `${JSON.stringify({
        address,
        query,
        url: lookupUrl,
        results: answer.locations.length,
        matchedLocationIds: matched,
        sha256: sha256(answer.buffer),
        at: new Date(clock()).toISOString(),
      })}\n`,
    );
    doneQueries.add(address);
    stats.lookups += 1;
  };

  const streets = new Map();
  for (const address of addresses) {
    const parsed = parseSitusAddress(address);
    if (!parsed) continue;
    stats.addresses += 1;
    if (doneQueries.has(address)) {
      stats.skipped += 1;
      continue;
    }
    if (!streets.has(parsed.core)) streets.set(parsed.core, []);
    streets.get(parsed.core).push({ address, ...parsed });
  }
  for (const [core, entries] of [...streets].sort(([a], [b]) => a.localeCompare(b))) {
    const street = await lookup(core);
    const perAddress = street.locations.length >= lookupCap;
    for (const entry of entries) {
      const answer = perAddress ? await lookup(`${entry.number} ${core}`) : street;
      const matched = [];
      for (const location of matchMygovLocations(answer.locations, entry)) matched.push(await fetchProjects(location));
      await record(entry.address, perAddress ? `${entry.number} ${core}` : core, answer, matched);
    }
    log({ event: "mygov_street", core, addresses: entries.length, perAddress });
  }
  const summary = { tenant, ...stats, locationsFetched: fetchedLocations.size, completedAt: new Date(clock()).toISOString() };
  await writeFile(path.join(outDir, "DONE.json"), `${JSON.stringify(summary, null, 1)}\n`);
  return summary;
}

/** Read back `{project, location, request}` for every project of a collected tenant. */
export async function* readMygovRows(dir) {
  for (const receipt of await readLines(path.join(dir, "receipts.ndjson"))) {
    let body;
    try {
      body = JSON.parse(await readFile(path.join(dir, receipt.file), "utf8"));
    } catch (error) {
      if (error?.code === "ENOENT") continue;
      throw error;
    }
    const request = {
      method: "POST",
      url: receipt.url,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: receipt.body,
    };
    const location = { id: receipt.locationId, address: receipt.locationAddress };
    for (const project of body?.projects ?? []) yield { project, location, request };
  }
}
