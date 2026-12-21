// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { CARD_TYPE, getConfigForm, resolveConfig } from "../src/config";
import { clearStatisticsCache } from "../src/stats";
import type { PowerOriginCardConfig } from "../src/types";
import { IDS, SCENARIOS, makeHass, type Scenario } from "./fixtures";

/*
 * An off-grid system has no grid to draw and no tariff to price. The sensors
 * still disagree by a few watts, and that disagreement must not turn up as a
 * grid that is not there.
 */

const config = (overrides: Partial<PowerOriginCardConfig> = {}): PowerOriginCardConfig => ({
  type: `custom:${CARD_TYPE}`,
  battery_capacity: 13100,
  entities: { ...IDS, price_export: "sensor.price_export" },
  today: { money: true, split: true, month: true },
  ...overrides
});

async function render(card: PowerOriginCardConfig, scenario: Scenario) {
  clearStatisticsCache();
  const element = document.createElement(CARD_TYPE) as HTMLElement & {
    setConfig(config: PowerOriginCardConfig): void;
    hass: unknown;
    updateComplete: Promise<unknown>;
  };
  element.setConfig(card);
  document.body.append(element);
  element.hass = makeHass(scenario);
  await element.updateComplete;
  await new Promise((resolve) => setTimeout(resolve, 0));
  element.hass = makeHass(scenario);
  await element.updateComplete;
  const root = element.shadowRoot as ShadowRoot;
  const text = [...root.children]
    .filter((child) => child.tagName !== "STYLE")
    .map((child) => child.textContent ?? "")
    .join(" ")
    .replace(/\s+/g, " ");
  return { root, text };
}

beforeAll(async () => {
  await import("../src/power-origin-card");
});

afterEach(() => {
  document.body.innerHTML = "";
});

// The grid meter reads 1.9 kW here: on an island that can only be the sensors' own error.
const foggy = SCENARIOS.find((s) => s.name === "foggy morning, three sources")!;

describe("off the grid", () => {
  it("leaves a card without the switch exactly as it was", () => {
    const plain = resolveConfig(config());
    expect(plain.off_grid).toBe(false);
    expect(plain.entities.grid_power).toBe(IDS.grid_power);
    expect(plain.today.money).toBe(true);
    expect(plain.ring.meter_shows).toBe("grid");
  });

  it("drops the grid's sensors and every price, and turns grid views into ones that are not", () => {
    const resolved = resolveConfig(
      config({
        off_grid: true,
        chip_alarm: true,
        head_price: true,
        ring: { columns: "two", meter_shows: "grid", meter_second_shows: "money", center: "autarky", import_red: true, import_switch: true },
        today: { money: true, split: true, payoff_year: true, stats: ["peak", "autarky", "import"] },
        battery: { extra: "saved" }
      })
    );
    for (const key of ["grid_power", "import_today", "export_today", "cost_today", "price_import", "price_export"] as const) {
      expect(resolved.entities[key]).toBeUndefined();
    }
    expect(resolved.ring.meter_shows).toBe("balance");
    expect(resolved.ring.meter_second_shows).toBe("balance");
    expect(resolved.ring.center).toBe("power");
    expect(resolved.ring.import_red).toBe(false);
    expect(resolved.ring.import_switch).toBe(false);
    expect(resolved.chip_alarm).toBe(false);
    expect(resolved.head_price).toBe(false);
    expect(resolved.today.money).toBe(false);
    expect(resolved.today.split).toBe(false);
    expect(resolved.today.payoff_year).toBe(false);
    expect(resolved.today.stats).toEqual(["peak"]);
    expect(resolved.battery.extra).toBe("none");
  });

  it("lays no scale under the ring, since the scale is the grid's needle", () => {
    expect(resolveConfig(config({ off_grid: true, ring: { columns: "scale" } })).ring.columns).toBe("none");
  });

  it("draws no grid and no money, even when the meter reads one", async () => {
    const { root, text } = await render(config({ off_grid: true }), foggy);
    expect(root.querySelector(".seg.grid")).toBeNull();
    expect(root.querySelector(".seg")).toBeTruthy();
    expect(text).not.toContain("€");
    expect(text).not.toContain("Netz");
    expect(text).not.toMatch(/NaN|undefined|null|Infinity/);
  });

  it("gives what the sensors do not add up to to the sun, not to a grid", async () => {
    const { root } = await render(
      config({ off_grid: true, entities: { ...IDS, grid_power: undefined } }),
      foggy
    );
    expect(root.querySelector(".seg.grid")).toBeNull();
    expect(root.querySelector(".seg.solar")).toBeTruthy();
  });

  it("stands no grid in the corners or the flow", async () => {
    const corners = await render(config({ off_grid: true, ring: { view: "corners" } }), foggy);
    expect(corners.root.querySelector(".rc.grid")).toBeNull();
    expect(corners.text).not.toContain("Autarkie");

    const flow = await render(config({ off_grid: true, ring: { view: "flow" } }), foggy);
    expect(flow.root.querySelectorAll(".fv-node").length).toBe(3);
    expect(flow.root.querySelector(".fv-node.grid")).toBeNull();
    expect(flow.root.querySelector(".flow-view")?.getAttribute("aria-label")).not.toContain("Netz");
  });

  it("offers the switch, and nothing about the grid once it is on", () => {
    const names = (card: PowerOriginCardConfig) => JSON.stringify(getConfigForm("en", card).schema);
    const before = names(config());
    expect(before).toContain('"off_grid"');
    expect(before).toContain('"grid_power"');
    const after = names(config({ off_grid: true }));
    for (const field of ["grid_power", "price_import", "cost_today", "import_red", "chip_alarm", "head_price", "grid_invert"]) {
      expect(after).not.toContain(`"${field}"`);
    }
    expect(after).not.toContain('"value":"money"');
  });
});
