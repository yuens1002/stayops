/**
 * Calendar page — Track F / D6 (owner spec §5.2), interactive in 2B / D8.
 *
 * Month timeline grid: rows = units, columns = days, bookings as horizontal
 * bars, with turnover / maintenance / routine markers and a legend. The grid
 * itself is `OwnerCalendarTimeline`, now a client component that switches
 * months across the rolling window and reveals per-event detail in a popover
 * (D8 / AC-UI-4, AC-UI-5). The window is prepared here on the server from
 * fixtures (zero backend); the client component owns only the interaction.
 *
 * Server component.
 */
import { OwnerCalendarTimeline } from "@/components/a2ui/owner-chrome/OwnerCalendarTimeline";
import { OwnerPageHeader } from "@/components/a2ui/owner-chrome/OwnerPageHeader";
import {
  DEMO_TODAY,
  OWNER_CALENDAR_ANCHOR,
  OWNER_CALENDAR_MONTHS,
} from "@/components/a2ui/owner-chrome/fixtures";

export default function CalendarPage() {
  return (
    <div className="flex flex-col gap-5">
      <OwnerPageHeader
        title="Calendar"
        subtitle="Bookings, turnovers, and routine visits across your units."
      />
      <OwnerCalendarTimeline
        months={OWNER_CALENDAR_MONTHS}
        anchorMonth={OWNER_CALENDAR_ANCHOR}
        today={DEMO_TODAY}
      />
    </div>
  );
}
