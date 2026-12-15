import { beforeEach, describe, expect, it, vi } from "vitest";
import { draftOf, saveDraft, sharesOf } from "./Classification";

const mock = vi.hoisted(() => ({ setClassification: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, ...mock } };
});

describe("classification draft", () => {
  beforeEach(() => vi.clearAllMocks());

  it("turns rows into shares and drops empty ones", () => {
    expect(
      sharesOf([
        { category: "45", text: "60" },
        { category: "40", text: "40" },
        { category: "", text: "10" },
        { category: "35", text: "" },
      ]),
    ).toEqual([
      { category: "45", weight_bp: 6000 },
      { category: "40", weight_bp: 4000 },
    ]);
    expect(sharesOf([{ category: "4", text: "" }], true)).toEqual([{ category: "4", weight_bp: 10000 }]);
  });

  it("only saves classifications that changed", async () => {
    const before = draftOf([
      { security_id: "s", taxonomy: "sectors", category: "45", weight_bp: 10000, source: "wealthfolio" },
      { security_id: "s", taxonomy: "risk", category: "4", weight_bp: 10000, source: "manual" },
    ]);
    const draft = { ...before, regions: [{ category: "country_DE", text: "100" }] };
    await saveDraft("s", draft, before);
    expect(mock.setClassification).toHaveBeenCalledTimes(1);
    expect(mock.setClassification).toHaveBeenCalledWith("s", "regions", [{ category: "country_DE", weight_bp: 10000 }]);
  });
});
