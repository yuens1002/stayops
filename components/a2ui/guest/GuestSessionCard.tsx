/**
 * `GuestSessionCard` — Track F / D3, guest spec §3 / §8.
 *
 * The concierge-link card: "Your private concierge link — valid for your whole
 * stay… Also sent to your email." Post-pivot the link is owner-issued (guest
 * spec §10), so the card is purely informational — one link out, no actions.
 */
import { MailIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { CatalogComponentProps } from "@/components/a2ui/registry";

import { DetailList, DetailRow } from "./DetailRow";
import { formatShortDate } from "@/lib/format";

export function GuestSessionCard({
  conciergeUrl,
  propertyName,
  guestName,
  expiresAt,
  emailedTo,
}: CatalogComponentProps<"GuestSessionCard">) {
  return (
    <Card data-a2ui-component="GuestSessionCard">
      <CardHeader>
        <CardTitle>
          {guestName
            ? `${guestName}, here's your private concierge link`
            : "Your private concierge link"}
        </CardTitle>
        <p className="font-prose text-sm text-muted-foreground">
          Valid for your whole stay at {propertyName} — ask about the space, the
          house rules, or report a problem any time. No account, no password.
        </p>
      </CardHeader>
      <CardContent>
        <p className="rounded-lg bg-surface-paper px-3 py-2 font-system text-xs break-all ring-1 ring-card-border">
          {conciergeUrl}
        </p>
        <DetailList>
          <DetailRow label="Expires">
            {expiresAt
              ? `After checkout · ${formatShortDate(expiresAt)}`
              : "After checkout"}
          </DetailRow>
          {emailedTo ? (
            <DetailRow label="Also sent to">
              <span className="inline-flex items-center gap-1.5">
                <MailIcon aria-hidden="true" className="size-3.5" />
                {emailedTo}
              </span>
            </DetailRow>
          ) : null}
        </DetailList>
      </CardContent>
      <CardFooter>
        <Button asChild size="lg" className="w-full">
          <a href={conciergeUrl}>Open your concierge</a>
        </Button>
      </CardFooter>
    </Card>
  );
}
