/**
 * Portfolio import file schema (M1 / D2).
 *
 * A `PortfolioFile` is the JSON the CLI importer (`scripts/import-portfolio.ts`)
 * and {@link import("./importPortfolio").importPortfolio} consume to populate an
 * empty StayOps instance. It is the owner's whole portfolio in one document:
 * properties → units (config, rates, access info, house rules, an optional iCal
 * import feed) plus an optional contacts list.
 *
 * Single-owner model: properties/units/calendar_feeds carry NO owner column
 * (see lib/db/schema/{properties,calendar}.ts), so this is a GLOBAL import — the
 * schema deliberately has no owner field.
 *
 * `ref` is a stable, human-readable slug that identifies an entity WITHIN the
 * file (useful for diffs and future cross-references). It is NOT persisted — the
 * schema has no slug column — so the importer's idempotency key is the natural
 * key instead: property `name`, and `(propertyId, label)` for a unit. The
 * superRefine below enforces that those natural keys (and every `ref`) are
 * unique inside a single file, so no two entries silently collapse onto one row.
 */
import { z } from "zod";

import {
  calendarPlatformEnum,
  contactTypeEnum,
  rateTypeEnum,
  unitTypeEnum,
} from "@/lib/db/schema";

// A stable slug identifying an entity within the file (not persisted).
const refSchema = z.string().trim().min(1);

export const portfolioUnitSchema = z.object({
  ref: refSchema,
  label: z.string().trim().min(1),
  unitType: z.enum(unitTypeEnum.enumValues),
  bedrooms: z.int().nonnegative().optional(),
  bathrooms: z.int().nonnegative().optional(),
  maxGuests: z.int().positive(),
  // Typed rate collection: a unit may be listed per_night, per_month, or both.
  // At least one rate is required on import; the per-unit uniqueness of rate
  // types is enforced in the file superRefine below.
  rates: z
    .array(
      z.object({
        rateType: z.enum(rateTypeEnum.enumValues),
        amountCents: z.int().nonnegative(),
      }),
    )
    .min(1),
  description: z.string().trim().min(1).optional(),
  features: z.array(z.string().trim().min(1)).optional(),
  amenities: z.array(z.string().trim().min(1)).optional(),
  // SOURCE image URLs to rehost into Vercel Blob at import time. Distinct from
  // the DB `photos` field (units.photos), which holds the StayOps-owned Blob
  // URLs the importer produces from these — see lib/portfolio/rehostPhotos.ts.
  photoUrls: z.array(z.url()).optional(),
  // A LOCAL directory (relative to data/property-images/) of source photos to
  // rehost. Each image is content-hashed and uploaded once, so a photo shared
  // across units (a whole-house shot copied into several room folders) is stored
  // in Blob a single time and referenced by every unit. Takes precedence over
  // photoUrls when both are present.
  photoDir: z.string().trim().min(1).optional(),
  wifiNetwork: z.string().trim().min(1).optional(),
  wifiPassword: z.string().trim().min(1).optional(),
  doorCode: z.string().trim().min(1).optional(),
  houseManual: z.string().trim().min(1).optional(),
  houseRules: z.string().trim().min(1).optional(),
  // Per-unit iCal IMPORT feed (Airbnb/Furnished Finder/other). When present the
  // importer creates/updates one calendar_feeds row for the unit; the platform
  // is inferred from the URL host (see importPortfolio.inferPlatform).
  icalImportUrl: z.url().optional(),
  // Optional explicit feed platform. Overrides host inference — needed when the
  // import URL host does not encode the platform (e.g. the D7 golden-path test
  // world serves fixtures from a local host that would otherwise infer `other`
  // and be skipped by the sync reconciler). Omit for real portfolios.
  platform: z.enum(calendarPlatformEnum.enumValues).optional(),
});
export type PortfolioUnit = z.infer<typeof portfolioUnitSchema>;

export const portfolioPropertySchema = z.object({
  ref: refSchema,
  name: z.string().trim().min(1),
  address: z.string().trim().min(1),
  description: z.string().trim().min(1).optional(),
  units: z.array(portfolioUnitSchema).min(1),
});
export type PortfolioProperty = z.infer<typeof portfolioPropertySchema>;

// Contacts use the schema's `type` enum (cleaner/maintenance/other), not a
// free-text role — the contacts table (lib/db/schema/contacts.ts) is the
// authority.
export const portfolioContactSchema = z.object({
  name: z.string().trim().min(1),
  type: z.enum(contactTypeEnum.enumValues),
  phone: z.string().trim().min(1).optional(),
  email: z.email().optional(),
  defaultRateCents: z.int().nonnegative().optional(),
});
export type PortfolioContact = z.infer<typeof portfolioContactSchema>;

export const portfolioFileSchema = z
  .object({
    properties: z.array(portfolioPropertySchema).min(1),
    contacts: z.array(portfolioContactSchema).optional(),
  })
  .superRefine((file, ctx) => {
    // Every `ref` is unique across the whole file, so cross-references (and
    // human diffs) are unambiguous.
    const seenRefs = new Set<string>();
    const requireUniqueRef = (ref: string, path: (string | number)[]) => {
      if (seenRefs.has(ref)) {
        ctx.addIssue({ code: "custom", message: `duplicate ref "${ref}"`, path });
      } else {
        seenRefs.add(ref);
      }
    };

    // Property name is the importer's upsert key — two entries sharing a name
    // would collapse onto one DB row. Reject at validation, not mid-import.
    const seenPropertyNames = new Set<string>();
    file.properties.forEach((property, pi) => {
      requireUniqueRef(property.ref, ["properties", pi, "ref"]);
      if (seenPropertyNames.has(property.name)) {
        ctx.addIssue({
          code: "custom",
          message: `duplicate property name "${property.name}"`,
          path: ["properties", pi, "name"],
        });
      } else {
        seenPropertyNames.add(property.name);
      }

      // Unit label is the upsert key within a property.
      const seenLabels = new Set<string>();
      property.units.forEach((unit, ui) => {
        requireUniqueRef(unit.ref, ["properties", pi, "units", ui, "ref"]);
        if (seenLabels.has(unit.label)) {
          ctx.addIssue({
            code: "custom",
            message: `duplicate unit label "${unit.label}" in property "${property.name}"`,
            path: ["properties", pi, "units", ui, "label"],
          });
        } else {
          seenLabels.add(unit.label);
        }

        // A unit may list per_night and per_month, but never the same rate
        // type twice — two entries would silently collide on one price.
        const seenRateTypes = new Set<string>();
        unit.rates.forEach((rate, ri) => {
          if (seenRateTypes.has(rate.rateType)) {
            ctx.addIssue({
              code: "custom",
              message: `duplicate rate type "${rate.rateType}" for unit "${unit.label}"`,
              path: ["properties", pi, "units", ui, "rates", ri, "rateType"],
            });
          } else {
            seenRateTypes.add(rate.rateType);
          }
        });
      });
    });

    // Contact name is the importer's upsert key for contacts.
    const seenContactNames = new Set<string>();
    file.contacts?.forEach((contact, ci) => {
      if (seenContactNames.has(contact.name)) {
        ctx.addIssue({
          code: "custom",
          message: `duplicate contact name "${contact.name}"`,
          path: ["contacts", ci, "name"],
        });
      } else {
        seenContactNames.add(contact.name);
      }
    });
  });
export type PortfolioFile = z.infer<typeof portfolioFileSchema>;
