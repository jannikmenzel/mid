export interface DiffLine {
  kind: "added" | "removed" | "same" | "place";
  text: string;
}

export function readDiff(diff: string): DiffLine[] {
  const lines = diff.replace(/\n$/, "").split("\n");
  const start = lines.findIndex((line) => line.startsWith("@@"));
  if (start < 0) return [];
  return lines
    .slice(start)
    .filter((line) => !line.startsWith("\\"))
    .map((line) => {
      if (line.startsWith("@@")) return { kind: "place", text: line.replace(/^@@ -\S+ \+(\d+)\S* @@.*$/, "$1") };
      return { kind: line[0] === "+" ? "added" : line[0] === "-" ? "removed" : "same", text: line.slice(1).replace(/\r$/, "") };
    });
}
