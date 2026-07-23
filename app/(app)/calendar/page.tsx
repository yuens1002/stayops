/**
 * Calendar page — Track F / D6 (owner spec §5.2).
 *
 * Month timeline grid: rows = units, columns = days, bookings as horizontal
 * bars (guest, party size, pets — no pricing), with turnover / maintenance /
 * routine markers and a legend. Read-only (lock chip); the grid itself is
 * `OwnerCalendarTimeline`. Fixture data (`OWNER_CALENDAR`), zero backend.
 *
 * Server component.
 */
import { OwnerCalendarTimeline } from "@/components/a2ui/owner-chrome/OwnerCalendarTimeline";
import { OwnerPageHeader } from "@/components/a2ui/owner-chrome/OwnerPageHeader";
import { OWNER_CALENDAR } from "@/components/a2ui/owner-chrome/fixtures";

export default function CalendarPage() {
  return (
    <div className="flex flex-col gap-5">
      <OwnerPageHeader
        title="Calendar"
        subtitle="Bookings, turnovers, and routine visits across your units."
      />
      <OwnerCalendarTimeline calendar={OWNER_CALENDAR} />
    </div>
  );
}
