/**
 * Track F / D2 — renderer safety (AC-FN-2).
 *
 * Asserts, via `react-dom/server` static markup (no jsdom needed):
 * - an unknown component type renders the fallback card, never a throw;
 * - malformed instances (bad props, non-object input) also fall back;
 * - every component in every fixture dispatches past the fallback (parse +
 *   registry dispatch path — placeholder until D3–D5 register, real
 *   implementation after);
 * - a registered implementation receives the validated catalog props.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Renderer } from "../components/a2ui/Renderer";
import {
  registerA2uiComponent,
  type CatalogComponentProps,
} from "../components/a2ui/registry";
import { surfaceEnvelopeSchema } from "../lib/a2ui/protocol";
import { loadFixtureFiles } from "./helpers/fixtures";

const FALLBACK_MARKER = 'data-a2ui="fallback"';
const PLACEHOLDER_MARKER = 'data-a2ui="placeholder"';

function render(component: unknown): string {
  return renderToStaticMarkup(<Renderer component={component} />);
}

describe("Renderer safety (AC-FN-2)", () => {
  it("renders the fallback card for an unknown component type, without throwing", () => {
    let markup = "";
    expect(() => {
      markup = render({ id: "cmp-1", type: "NotACatalogCard", props: {} });
    }).not.toThrow();
    expect(markup).toContain(FALLBACK_MARKER);
    expect(markup).toContain("NotACatalogCard");
  });

  it("renders the fallback card for a catalog type with invalid props", () => {
    const markup = render({ id: "cmp-2", type: "HouseRulesCard", props: {} });
    expect(markup).toContain(FALLBACK_MARKER);
  });

  it("renders the fallback card for a non-object instance", () => {
    for (const input of [null, 42, "surface", ["nope"]]) {
      expect(render(input)).toContain(FALLBACK_MARKER);
    }
  });
});

describe("Renderer dispatch (AC-FN-2 / AC-UI-2)", () => {
  it("dispatches every fixture component past the fallback", () => {
    for (const { name, envelope } of loadFixtureFiles()) {
      const surface = surfaceEnvelopeSchema.parse(envelope);
      for (const component of surface.components) {
        const markup = render(component);
        expect(
          markup,
          `${name} → ${component.type} must not hit the unknown-type fallback`,
        ).not.toContain(FALLBACK_MARKER);
      }
    }
  });

  it("renders a registered implementation with validated props instead of the placeholder", () => {
    // Runs after the fixture sweep above; the registration sticks for the
    // remainder of this file only (fresh module registry per test run).
    registerA2uiComponent(
      "HouseRulesCard",
      (props: CatalogComponentProps<"HouseRulesCard">) => (
        <ul data-testid="house-rules-impl">
          {props.rules.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ul>
      ),
    );
    const markup = render({
      id: "cmp-3",
      type: "HouseRulesCard",
      props: { rules: ["No smoking", "Quiet hours after 10 PM"] },
    });
    expect(markup).toContain('data-testid="house-rules-impl"');
    expect(markup).toContain("Quiet hours after 10 PM");
    expect(markup).not.toContain(PLACEHOLDER_MARKER);
    expect(markup).not.toContain(FALLBACK_MARKER);
  });
});
