import { expect, it } from "vitest";
import { Places, readTarget } from "./places";

it("finds the nearest note like the Rust side", () => {
  const places = new Places(["A/Note.md", "Note.md", "B/C/Note.md", "Media/Note.pdf"]);
  expect(places.resolve("X.md", "note")).toBe("Note.md");
  expect(places.resolve("A/Other.md", "Note")).toBe("A/Note.md");
  expect(places.resolve("X.md", "C/Note")).toBe("B/C/Note.md");
  expect(places.resolve("X.md", "Note.pdf")).toBe("Media/Note.pdf");
  expect(places.resolve("B/x.md", "../A/Note.md")).toBe("A/Note.md");
  expect(places.resolve("X.md", "Nothing")).toBeNull();
  expect(places.shortest("X.md", "B/C/Note.md")).toBe("B/C/Note");
  expect(places.shortest("X.md", "Media/Note.pdf")).toBe("Note.pdf");
});

it("reads the parts of a link", () => {
  expect(readTarget("A/b#c d|e")).toEqual({ name: "A/b", heading: "c d", label: "e" });
  expect(readTarget("pic.png\\|300")).toEqual({ name: "pic.png", heading: null, label: "300" });
});
