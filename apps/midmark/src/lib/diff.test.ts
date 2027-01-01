import { expect, it } from "vitest";
import { readDiff } from "./diff";

it("reads the lines of a diff without its head", () => {
  const diff = "diff --git a/a.md b/a.md\n--- a/a.md\n+++ b/a.md\n@@ -3,2 +4,2 @@ Title\n same\n-- old\n+new\n\\ No newline at end of file\n";
  expect(readDiff(diff)).toEqual([
    { kind: "place", text: "4" },
    { kind: "same", text: "same" },
    { kind: "removed", text: "- old" },
    { kind: "added", text: "new" },
  ]);
  expect(readDiff("Binary files differ\n")).toEqual([]);
});
