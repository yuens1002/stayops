/**
 * `HouseRulesCard` — Track F / D3, guest spec §5.1.
 *
 * The compact answer to a plain house-rules question: a titled card and the
 * rules list, nothing else (the full rules also live behind the
 * `ReservationDetailCard` badge-tab, rendered by the same `RulesList`).
 */
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { CatalogComponentProps } from "@/components/a2ui/registry";

import { RulesList } from "./RulesList";

export function HouseRulesCard({
  propertyName,
  rules,
}: CatalogComponentProps<"HouseRulesCard">) {
  return (
    <Card data-a2ui-component="HouseRulesCard" size="sm">
      <CardHeader>
        <CardTitle>House rules</CardTitle>
        {propertyName ? (
          <p className="text-xs text-muted-foreground">{propertyName}</p>
        ) : null}
      </CardHeader>
      <CardContent>
        <RulesList rules={rules} />
      </CardContent>
    </Card>
  );
}
