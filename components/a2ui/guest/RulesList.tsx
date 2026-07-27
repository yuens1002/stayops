/**
 * House-rules list — Track F / D3.
 *
 * Shared by `HouseRulesCard` (the compact answer card, guest spec §5.1) and
 * the `ReservationDetailCard` "House rules" tab so the two always read the
 * same: serif rule text, §8 divider between rows, never after the last.
 */
export function RulesList({ rules }: { rules: readonly string[] }) {
  return (
    <ul>
      {rules.map((rule) => (
        <li
          key={rule}
          className="border-b border-divider py-2 font-prose text-sm last:border-b-0"
        >
          {rule}
        </li>
      ))}
    </ul>
  );
}
