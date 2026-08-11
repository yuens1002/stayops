import {
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// docs/PLAN.md "Data model" — properties / units.

export const unitTypeEnum = pgEnum("unit_type", [
  "whole_property",
  "adu",
  "private_room",
  "shared_room",
]);

// A unit may be listed per-night, per-month, or BOTH at once (contract
// amendment 2026-08-07). Each typed rate is one entry in the unit's `rates`
// collection below.
export const rateTypeEnum = pgEnum("rate_type", ["per_night", "per_month"]);

/**
 * One typed price a unit is offered at. A unit carries a small, fixed set of
 * these (0, 1, or 2 — at most one per {@link rateTypeEnum} value), embedded as
 * an owned JSONB composition on the unit rather than a child table: rates are
 * always read with the unit, so embedding avoids a join at every unit read.
 * This type is the single source of truth for the rate shape across the app.
 */
export type UnitRate = {
  rateType: (typeof rateTypeEnum.enumValues)[number];
  amountCents: number;
};

/**
 * One listing photo for a unit. `url` is a StayOps-owned Vercel Blob URL (the
 * portfolio importer rehosts source image URLs into our Blob store at import
 * time — see lib/portfolio/rehostPhotos.ts — so the DB never depends on a
 * third-party host staying up). `alt` is optional caption/accessibility text.
 * Embedded as an owned JSONB collection on the unit (amendment 2026-08-09),
 * mirroring {@link UnitRate}: photos are always read with the unit. This type is
 * the single source of truth for the photo shape across the app.
 */
export type UnitPhoto = { url: string; alt?: string };

// Owner spec §4 portfolio list: status pill Active/Inactive.
export const unitStatusEnum = pgEnum("unit_status", ["active", "inactive"]);

export const properties = pgTable("properties", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  address: text("address").notNull(),
  // Property-level prose for the owner /properties card (2A design review).
  description: text("description"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const units = pgTable(
  "units",
  {
  id: uuid("id").primaryKey().defaultRandom(),
  propertyId: uuid("property_id")
    .notNull()
    .references(() => properties.id),
  label: text("label").notNull(),
  unitType: unitTypeEnum("unit_type").notNull(),
  // Typed rate collection: per_night and/or per_month (contract amendment
  // 2026-08-07, replaces the single nightly-rate integer). At most one entry
  // per rate type; may be empty for a not-yet-priced unit.
  rates: jsonb("rates").$type<UnitRate[]>().notNull().default([]),
  // Listing photos (amendment 2026-08-09). Each url is a StayOps-owned Vercel
  // Blob URL the importer rehosts from source image URLs; may be empty for a
  // not-yet-photographed unit. Display UI (gallery/hero) is a separate task.
  photos: jsonb("photos").$type<UnitPhoto[]>().notNull().default([]),
  maxGuests: integer("max_guests").notNull(),
  // Space detail for the guest ReservationDetailCard + owner property card
  // (2A design review, contract amendment 2026-07-28). description is prose;
  // features/amenities are short chip labels; bedrooms/bathrooms drive the
  // "3BR/2BA" config line (maxGuests already carries "Sleeps N").
  description: text("description"),
  features: jsonb("features").$type<string[]>().notNull().default([]),
  amenities: jsonb("amenities").$type<string[]>().notNull().default([]),
  bedrooms: integer("bedrooms"),
  bathrooms: integer("bathrooms"),
  houseRules: text("house_rules"),
  status: unitStatusEnum("status").notNull().default("active"),
  // Access info (wifi/door code/house manual) renders on the guest concierge
  // but is LOCKED until 24h before check-in (guest spec §3);
  // cancellation_policy is informational copy only (cancellations happen on
  // the booking platform — 2026-07-23 pivot).
  wifiNetwork: text("wifi_network"),
  wifiPassword: text("wifi_password"),
  doorCode: text("door_code"),
  houseManual: text("house_manual"),
  cancellationPolicy: text("cancellation_policy"),
  // Capability token for the unit's iCal EXPORT feed
  // (/api/ical/{unitExportToken}.ics) — rotate to revoke the old URL.
  icalExportToken: uuid("ical_export_token").notNull().defaultRandom(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  },
  (t) => [uniqueIndex("units_ical_export_token_idx").on(t.icalExportToken)],
);
