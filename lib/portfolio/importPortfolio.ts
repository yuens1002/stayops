/**
 * Portfolio importer (M1 / D2) — populate a StayOps instance from a JSON file.
 *
 * `importPortfolio(data)` validates a {@link PortfolioFile} and UPSERTS it
 * idempotently: re-running the same file changes no row counts, only refreshes
 * mutable fields. It is the double-duty path for real onboarding data AND the
 * D7 calendar-sync golden-path test world (data/portfolio.example.json).
 *
 * Idempotency key = natural key (no slug column exists): property by `name`,
 * unit by `(propertyId, label)`, calendar feed by `unitId` (the file format
 * carries one import URL per unit, so the importer owns THE feed per unit),
 * contact by `name`. Each entity is looked up, then inserted or updated.
 *
 * Field fidelity: the create* service input schemas (propertyService,
 * contactService) are narrow strictObjects that intentionally do not expose
 * every column (unit features/amenities/bedrooms/bathrooms/description; property
 * description). Writes therefore go direct to the schema here — the same
 * convention scripts/seed.ts uses — while service READS (listProperties,
 * listUnits, listContacts) drive the idempotency lookups. Contacts fully fit the
 * contactService boundary, so their writes compose createContact/updateContact.
 *
 * No transaction: the Neon HTTP driver has no interactive transactions. Writes
 * are sequential awaits; a partial failure is recovered by simply re-running —
 * the upsert is idempotent, so a second run completes what the first left off.
 *
 * The unit UPDATE set never includes `icalExportToken` (re-import must not
 * rotate a unit's export feed — rotation is revocation, AC-FN-1), `id`,
 * `createdAt`, `propertyId` (units don't move), or `status` (owner's
 * active/inactive toggle is not the importer's to clobber). The feed UPDATE set
 * never touches `lastSyncedAt`/`lastHash` — that is the sync cron's state.
 *
 * Listing photos are rehosted from the file's source `photoUrls` into Vercel
 * Blob exactly once (see the unit loop + lib/portfolio/rehostPhotos.ts): a unit
 * that already has non-empty `photos` is left untouched, so re-imports never
 * duplicate Blob objects. When no rehost happens the `photos` column is omitted
 * from the write, preserving any existing value.
 */
import { readdirSync } from "node:fs";
import { resolve } from "node:path";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  calendarFeeds,
  calendarPlatformEnum,
  properties,
  units,
} from "@/lib/db/schema";
import {
  createContact,
  listContacts,
  updateContact,
} from "@/lib/services/contactService";
import { listProperties, listUnits } from "@/lib/services/propertyService";

import type { UnitPhoto } from "@/lib/db/schema";

import { rehostLocalPhotos, rehostPhotos } from "./rehostPhotos";
import { portfolioFileSchema, type PortfolioUnit } from "./schema";

type CalendarPlatform = (typeof calendarPlatformEnum.enumValues)[number];
type UpsertAction = "created" | "updated";

/** Root for a unit's `photoDir` (relative). The owner drops per-unit photo
 *  folders here; the importer content-hashes + dedupes them into Blob. */
const PORTFOLIO_IMAGES_ROOT = resolve(process.cwd(), "data/property-images");

const IMAGE_EXTENSIONS = new Set([".avif", ".jpg", ".jpeg", ".png", ".webp", ".gif"]);

/** Absolute paths of the image files directly in `dir` (non-recursive, sorted
 *  for stable order). A missing directory warns and yields no files. */
function listImageFiles(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    console.warn(`[importPortfolio] photoDir "${dir}" not found; no photos imported.`);
    return [];
  }
  return entries
    .filter((name) => IMAGE_EXTENSIONS.has(name.slice(name.lastIndexOf(".")).toLowerCase()))
    .sort()
    .map((name) => resolve(dir, name));
}

export interface PortfolioImportResult {
  properties: Array<{
    id: string;
    ref: string;
    name: string;
    action: UpsertAction;
  }>;
  units: Array<{
    id: string;
    ref: string;
    label: string;
    propertyId: string;
    action: UpsertAction;
  }>;
  feeds: Array<{ id: string; unitId: string; action: UpsertAction }>;
  contacts: Array<{ id: string; name: string; action: UpsertAction }>;
}

/**
 * Infer the calendar platform from an import feed URL's host. Only `airbnb` and
 * `furnished_finder` map to a bookings.source in the sync reconciler
 * (lib/ingest/calendarSync.ts PLATFORM_TO_SOURCE); everything else is `other`.
 */
export function inferPlatform(url: string): CalendarPlatform {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    host = "";
  }
  if (host.includes("airbnb")) return "airbnb";
  if (host.includes("furnishedfinder")) return "furnished_finder";
  return "other";
}

/** Mutable unit columns the importer owns. Excludes id/createdAt/propertyId/
 *  status/icalExportToken by construction (see module doc). */
function unitColumnValues(unit: PortfolioUnit) {
  return {
    label: unit.label,
    unitType: unit.unitType,
    rates: unit.rates,
    maxGuests: unit.maxGuests,
    description: unit.description ?? null,
    features: unit.features ?? [],
    amenities: unit.amenities ?? [],
    bedrooms: unit.bedrooms ?? null,
    bathrooms: unit.bathrooms ?? null,
    houseRules: unit.houseRules ?? null,
    wifiNetwork: unit.wifiNetwork ?? null,
    wifiPassword: unit.wifiPassword ?? null,
    doorCode: unit.doorCode ?? null,
    houseManual: unit.houseManual ?? null,
  };
}

async function upsertUnitFeed(
  unitId: string,
  icalImportUrl: string,
  explicitPlatform?: CalendarPlatform,
): Promise<PortfolioImportResult["feeds"][number]> {
  // Explicit platform (from the file) wins; otherwise infer from the URL host.
  const platform = explicitPlatform ?? inferPlatform(icalImportUrl);
  // Match by unitId alone: one import feed per unit in the file format.
  const [existing] = await db
    .select()
    .from(calendarFeeds)
    .where(eq(calendarFeeds.unitId, unitId));

  if (existing) {
    const [row] = await db
      .update(calendarFeeds)
      .set({ url: icalImportUrl, platform })
      .where(eq(calendarFeeds.id, existing.id))
      .returning({ id: calendarFeeds.id });
    return { id: row.id, unitId, action: "updated" };
  }

  const [row] = await db
    .insert(calendarFeeds)
    .values({ unitId, url: icalImportUrl, platform })
    .returning({ id: calendarFeeds.id });
  return { id: row.id, unitId, action: "created" };
}

export async function importPortfolio(
  data: unknown,
): Promise<PortfolioImportResult> {
  const file = portfolioFileSchema.parse(data);

  const result: PortfolioImportResult = {
    properties: [],
    units: [],
    feeds: [],
    contacts: [],
  };

  // Run-scoped content-hash → Blob-URL cache. Spans every unit so a photo shared
  // across units (a whole-house shot duplicated into several room folders) is
  // uploaded exactly once and referenced by each unit that includes it.
  const photoCache = new Map<string, string>();

  const propertyByName = new Map(
    (await listProperties()).map((property) => [property.name, property]),
  );

  for (const property of file.properties) {
    const existingProperty = propertyByName.get(property.name);
    const propertyValues = {
      name: property.name,
      address: property.address,
      description: property.description ?? null,
    };

    let propertyId: string;
    if (existingProperty) {
      const [row] = await db
        .update(properties)
        .set({ address: propertyValues.address, description: propertyValues.description })
        .where(eq(properties.id, existingProperty.id))
        .returning({ id: properties.id });
      propertyId = row.id;
      result.properties.push({
        id: row.id,
        ref: property.ref,
        name: property.name,
        action: "updated",
      });
    } else {
      const [row] = await db
        .insert(properties)
        .values(propertyValues)
        .returning({ id: properties.id });
      propertyId = row.id;
      result.properties.push({
        id: row.id,
        ref: property.ref,
        name: property.name,
        action: "created",
      });
    }

    const unitByLabel = new Map(
      (await listUnits({ propertyId })).map((unit) => [unit.label, unit]),
    );

    for (const unit of property.units) {
      const existingUnit = unitByLabel.get(unit.label);

      // Listing photos: rehost the file's SOURCE image URLs into our Blob store
      // ONCE. Skip if this unit row already carries photos (a re-import must not
      // duplicate Blob objects). Note the emergent retry path: a unit first
      // imported before BLOB_READ_WRITE_TOKEN was provisioned persists `[]`, so
      // empty != non-empty and a later re-import DOES rehost — intended, do not
      // "fix". `rehostedPhotos` stays undefined when we don't rehost, so `photos`
      // is omitted from the write below and any existing value is preserved.
      let rehostedPhotos: UnitPhoto[] | undefined;
      const hasPhotoSource =
        Boolean(unit.photoDir) || (unit.photoUrls?.length ?? 0) > 0;
      if (hasPhotoSource) {
        if (existingUnit && existingUnit.photos.length > 0) {
          console.log(
            `[importPortfolio] unit "${unit.label}" already has ` +
              `${existingUnit.photos.length} photo(s); skipping rehost.`,
          );
        } else if (unit.photoDir) {
          // Local folder: content-hash + dedupe across units (photoDir wins).
          const files = listImageFiles(resolve(PORTFOLIO_IMAGES_ROOT, unit.photoDir));
          rehostedPhotos = await rehostLocalPhotos(files, photoCache);
        } else if (unit.photoUrls) {
          rehostedPhotos = await rehostPhotos(unit.photoUrls, unit.ref);
        }
      }

      const columnValues = unitColumnValues(unit);
      const writeValues =
        rehostedPhotos !== undefined
          ? { ...columnValues, photos: rehostedPhotos }
          : columnValues;

      let unitId: string;
      if (existingUnit) {
        const [row] = await db
          .update(units)
          .set(writeValues)
          .where(eq(units.id, existingUnit.id))
          .returning({ id: units.id });
        unitId = row.id;
        result.units.push({
          id: row.id,
          ref: unit.ref,
          label: unit.label,
          propertyId,
          action: "updated",
        });
      } else {
        const [row] = await db
          .insert(units)
          .values({ propertyId, ...writeValues })
          .returning({ id: units.id });
        unitId = row.id;
        result.units.push({
          id: row.id,
          ref: unit.ref,
          label: unit.label,
          propertyId,
          action: "created",
        });
      }

      if (unit.icalImportUrl) {
        result.feeds.push(
          await upsertUnitFeed(unitId, unit.icalImportUrl, unit.platform),
        );
      }
    }
  }

  if (file.contacts && file.contacts.length > 0) {
    const contactByName = new Map(
      (await listContacts()).map((contact) => [contact.name, contact]),
    );

    for (const contact of file.contacts) {
      const existingContact = contactByName.get(contact.name);
      if (existingContact) {
        await updateContact(existingContact.id, {
          type: contact.type,
          phone: contact.phone ?? null,
          email: contact.email ?? null,
          defaultRateCents: contact.defaultRateCents ?? null,
        });
        result.contacts.push({
          id: existingContact.id,
          name: contact.name,
          action: "updated",
        });
      } else {
        const row = await createContact({
          name: contact.name,
          type: contact.type,
          phone: contact.phone,
          email: contact.email,
          defaultRateCents: contact.defaultRateCents,
        });
        result.contacts.push({
          id: row.id,
          name: contact.name,
          action: "created",
        });
      }
    }
  }

  return result;
}
