import { describe, expect, test } from "vitest";
import { accountParts, categoryMonths, categoryStats, chartStep, groupMonths, liveStat, topCounterparties, withoutRefunds, groupFlow, lastMonths, monthRange, savingsRate, spread, statsMonths, summarize } from "./stats";

describe("monthRange", () => {
  test("lists every month inclusive across years", () => {
    expect(monthRange("2025-11", "2026-02")).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    expect(monthRange("2026-03", "2026-03")).toEqual(["2026-03"]);
    expect(monthRange("2026-04", "2026-03")).toEqual([]);
  });
});

describe("chart grouping", () => {
  const row = (month: string, revenue: number, expenses: number) => ({ month, revenue_cents: revenue, expenses_cents: expenses, profit_cents: revenue - expenses });

  test("keeps months up to three years and groups longer ranges", () => {
    expect(chartStep(36)).toBe("month");
    expect(chartStep(37)).toBe("quarter");
    expect(chartStep(96)).toBe("quarter");
    expect(chartStep(97)).toBe("year");
  });

  test("shows the monthly average of each quarter, also for partial ones", () => {
    const rows = [row("2024-02", 300, 100), row("2024-03", 100, 300), row("2024-04", 900, 0)];
    expect(groupFlow(rows, "quarter")).toEqual([row("2024-Q1", 200, 200), row("2024-Q2", 900, 0)]);
    expect(groupFlow(rows, "year")).toEqual([row("2024", 433, 133)]);
    expect(groupFlow(rows, "month")).toBe(rows);
  });
});

describe("statsMonths", () => {
  const now = new Date(2026, 10, 26);

  test("covers completed months from the first month with data", () => {
    expect(statsMonths(now, "2026-08")).toEqual(["2026-08", "2026-09", "2026-10"]);
    expect(statsMonths(now, null)).toEqual([]);
  });
});

describe("lastMonths", () => {
  test("ends with the last completed month", () => {
    const now = new Date(2026, 0, 15);
    expect(lastMonths(1, now)).toEqual({ from: "2025-12", to: "2025-12" });
    expect(lastMonths(3, now)).toEqual({ from: "2025-10", to: "2025-12" });
    expect(lastMonths(12, now)).toEqual({ from: "2025-01", to: "2025-12" });
  });
});

describe("spread", () => {
  test("describes how much monthly values move", () => {
    const s = spread([
      { month: "2026-01", cents: 1000 },
      { month: "2026-02", cents: 3000 },
      { month: "2026-03", cents: 2000 },
      { month: "2026-04", cents: 2000 },
    ])!;
    expect(s.avg).toBe(2000);
    expect(s.min).toEqual({ month: "2026-01", cents: 1000 });
    expect(s.max).toEqual({ month: "2026-02", cents: 3000 });
    expect(s.stdev).toBeCloseTo(707.1, 1);
  });

  test("is empty without values", () => {
    expect(spread([])).toBeNull();
  });
});

describe("savingsRate", () => {
  test("is the share of income that was not spent", () => {
    expect(savingsRate(300000, 240000)).toBeCloseTo(0.2);
    expect(savingsRate(100000, 150000)).toBeCloseTo(-0.5);
    expect(savingsRate(0, 5000)).toBeNull();
  });
});

describe("summarize", () => {
  test("fills months without bookings with zero", () => {
    const s = summarize(
      [
        { month: "2026-01", income_cents: 300000, expense_cents: 200000 },
        { month: "2026-03", income_cents: 300000, expense_cents: 250000 },
        { month: "2026-04", income_cents: 999999, expense_cents: 999999 },
      ],
      ["2026-01", "2026-02", "2026-03"],
    );
    expect(s.income!.avg).toBe(200000);
    expect(s.expense!.avg).toBe(150000);
    expect(s.income!.min).toEqual({ month: "2026-02", cents: 0 });
    expect(s.rate).toBeCloseTo(0.25);
  });
});

describe("categoryStats", () => {
  const top = { sub_id: null, sub_name: null, sub_color: null, sub_builtin: false };
  const flow = [
    { month: "2026-01", id: "food", name: "Food", color: "#c27c3a", builtin: true, ...top, income_cents: 0, expense_cents: 30000 },
    { month: "2026-02", id: "food", name: "Food", color: "#c27c3a", builtin: true, ...top, income_cents: 1000, expense_cents: 50000 },
    { month: "2026-02", id: "housing", name: "Housing", color: "#555", builtin: true, ...top, income_cents: 0, expense_cents: 90000 },
    { month: "2026-02", id: null, name: null, color: null, builtin: false, ...top, income_cents: 0, expense_cents: 10000 },
    { month: "2026-01", id: "salary", name: "Salary", color: "#2b7c64", builtin: true, ...top, income_cents: 250000, expense_cents: 0 },
    { month: "2025-12", id: "food", name: "Food", color: "#c27c3a", builtin: true, ...top, income_cents: 0, expense_cents: 77777 },
  ];
  const sub = (month: string, id: string, name: string, cents: number) => ({ month, id: "housing", name: "Housing", color: "#555", builtin: true, sub_id: id, sub_name: name, sub_color: "#777", sub_builtin: true, income_cents: 0, expense_cents: cents });
  const nested = [...flow, sub("2026-01", "rent", "Rent", 80000), sub("2026-02", "rent", "Rent", 80000), sub("2026-02", "energy", "Energy", 20000)];
  const months = ["2026-01", "2026-02"];

  test("ranks expense categories by total within the range", () => {
    const out = categoryStats(flow, months, "expense");
    expect(out.map((c) => c.id)).toEqual(["housing", "food", null]);
    const food = out[1];
    expect(food.total).toBe(80000);
    expect(food.avg).toBe(40000);
    expect(food.share).toBeCloseTo(80000 / 180000);
    expect(food.stdev).toBe(10000);
    expect(out[0].stdev).toBe(45000);
  });

  test("income side only keeps categories with income", () => {
    const out = categoryStats(flow, months, "income");
    expect(out.map((c) => [c.id, c.total])).toEqual([
      ["salary", 250000],
      ["food", 1000],
    ]);
  });

  test("main categories list their subcategories, the rest of the main category last", () => {
    const housing = categoryStats(nested, months, "expense").find((c) => c.id === "housing")!;
    expect(housing.total).toBe(270000);
    expect(housing.subs.map((c) => [c.id, c.name, c.total, c.avg, c.direct])).toEqual([
      ["rent", "Rent", 160000, 80000, false],
      ["energy", "Energy", 20000, 10000, false],
      ["housing", "Housing", 90000, 45000, true],
    ]);
    expect(housing.subs[0].share).toBeCloseTo(160000 / 360000);
    expect(housing.subs[0].parent).toEqual({ name: "Housing", builtin: true });
    expect(housing.subs[2].parent).toBeUndefined();
    expect(categoryStats(nested, months, "expense").find((c) => c.id === "food")!.subs).toEqual([]);
  });

  test("categoryMonths and liveStat find a subcategory", () => {
    expect(categoryMonths(nested, months, "rent", "expense")).toEqual([
      { month: "2026-02", cents: 80000 },
      { month: "2026-01", cents: 80000 },
    ]);
    expect(categoryMonths(nested, months, "housing", "expense")[0]).toEqual({ month: "2026-02", cents: 190000 });
    const list = categoryStats(nested, months, "expense");
    const energy = list.find((c) => c.id === "housing")!.subs[1];
    expect(liveStat({ ...energy, total: 1 }, list)).toBe(energy);
  });

  test("categoryMonths lists every month of the range for one category, newest first", () => {
    expect(categoryMonths(flow, months, "food", "expense")).toEqual([
      { month: "2026-02", cents: 50000 },
      { month: "2026-01", cents: 30000 },
    ]);
    expect(categoryMonths(flow, months, null, "expense")).toEqual([
      { month: "2026-02", cents: 10000 },
      { month: "2026-01", cents: 0 },
    ]);
    expect(categoryMonths(flow, months, "salary", "income")[1]).toEqual({ month: "2026-01", cents: 250000 });
  });
});

describe("topCounterparties", () => {
  const tx = (name: string | null, counterparty: string | null, amount_cents: number) => ({ name, counterparty, amount_cents });

  test("sums bookings per counterparty and ranks them", () => {
    const list = [tx(null, "Rewe", -2000), tx("Rewe", "REWE Markt 123", -3000), tx(null, "Lidl", -4000), tx(null, null, -100), tx(null, "Aldi", -500)];
    expect(topCounterparties(list, 3)).toEqual([
      { name: "Rewe", cents: 5000, count: 2 },
      { name: "Lidl", cents: 4000, count: 1 },
      { name: "Aldi", cents: 500, count: 1 },
    ]);
  });

  test("keeps bookings without a name together", () => {
    expect(topCounterparties([tx(null, null, 700), tx(null, "", 300)], 5)).toEqual([{ name: null, cents: 1000, count: 2 }]);
  });
});

describe("accountParts", () => {
  const value = (id: string, value_cents: number) => ({ id, name: id, value_cents });
  test("splits accounts into assets and debts, biggest debt first, without archived or empty ones", () => {
    const parts = accountParts([value("giro", 5000), value("kredit", -900000), value("karte", -1200), value("leer", 0), value("alt", -50)], new Set(["alt"]));
    expect(parts.assets).toEqual([{ key: "giro", label: "giro", value: 5000 }]);
    expect(parts.debts.map((d) => d.key)).toEqual(["kredit", "karte"]);
  });
});

describe("category details", () => {
  const stat = { id: "food", name: "Food", color: null, builtin: true, total: 800, avg: 400, share: 0.5, stdev: 100, subs: [], direct: false };

  test("withoutRefunds drops refunds like the category totals do", () => {
    const list = [
      { id: "a", category_id: "salary", refund_peer_id: null },
      { id: "b", category_id: "food", refund_peer_id: "x" },
      { id: "c", category_id: "refunds", refund_peer_id: null },
      { id: "d", category_id: null, refund_peer_id: null },
    ];
    expect(withoutRefunds(list).map((t) => t.id)).toEqual(["a", "d"]);
  });

  test("liveStat follows reloaded numbers and empties a category that is gone", () => {
    const fresh = { ...stat, total: 900 };
    expect(liveStat(stat, null)).toBe(stat);
    expect(liveStat(stat, [fresh])).toBe(fresh);
    expect(liveStat(stat, [])).toEqual({ ...stat, total: 0, avg: 0, share: 0, stdev: 0 });
  });

  test("groupMonths sums long ranges per quarter or year, newest first", () => {
    const values = [
      { month: "2025-01", cents: 100 },
      { month: "2024-12", cents: 200 },
      { month: "2024-11", cents: 300 },
      { month: "2024-09", cents: 400 },
    ];
    expect(groupMonths(values, "month")).toBe(values);
    expect(groupMonths(values, "quarter")).toEqual([
      { month: "2025-Q1", cents: 100 },
      { month: "2024-Q4", cents: 500 },
      { month: "2024-Q3", cents: 400 },
    ]);
    expect(groupMonths(values, "year")).toEqual([
      { month: "2025", cents: 100 },
      { month: "2024", cents: 900 },
    ]);
  });
});
