import { describe, expect, it } from "vitest";
import { targetOf } from "./files";
import { choices } from "./mention";
import { FILE_LINK, PAGE_LINK } from "./schema";

const page = (id: string, title: string) => ({ id, title, icon: null, type_id: null, space_id: "main", created_at: "", changed_at: "", trashed_at: null, unlisted: false, narrow: false });

describe("page links", () => {
  const pages = [page("1", "My garden"), page("2", "Garden"), page("3", "Notes")];

  it("offers matching pages and a new one", () => {
    expect(choices(pages, "gar").map((c) => c.label)).toEqual(["Garden", "My garden", 'New page "gar"']);
    expect(choices(pages, "garden").map((c) => c.label)).toEqual(["Garden", "My garden"]);
    expect(choices(pages, "")).toHaveLength(3);
  });

  it("accepts plain ids only", () => {
    expect(targetOf(`${PAGE_LINK}day:2026-03-01`, PAGE_LINK)).toBe("day:2026-03-01");
    for (const odd of [`${PAGE_LINK}../x`, PAGE_LINK, `${FILE_LINK}x`, "https://a", `${PAGE_LINK}a?b`]) expect(targetOf(odd, PAGE_LINK), odd).toBeNull();
  });
});
