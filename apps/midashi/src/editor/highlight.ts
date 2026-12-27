import dockerfile from "highlight.js/lib/languages/dockerfile";
import haskell from "highlight.js/lib/languages/haskell";
import latex from "highlight.js/lib/languages/latex";
import matlab from "highlight.js/lib/languages/matlab";
import scala from "highlight.js/lib/languages/scala";
import x86asm from "highlight.js/lib/languages/x86asm";
import { common, createLowlight } from "lowlight";

const lowlight = createLowlight({ ...common, dockerfile, haskell, latex, matlab, scala, x86asm });

type Tree = ReturnType<typeof lowlight.highlight>["children"][number];

export interface Piece {
  from: number;
  to: number;
  name: string;
}

export function piecesOf(language: string, text: string): Piece[] {
  if (!lowlight.registered(language)) return [];
  const pieces: Piece[] = [];
  let at = 0;
  const walk = (nodes: Tree[]) => {
    for (const node of nodes) {
      if (node.type === "text") at += node.value.length;
      if (node.type !== "element") continue;
      const from = at;
      walk(node.children as Tree[]);
      const names = node.properties.className;
      if (at > from && Array.isArray(names)) pieces.push({ from, to: at, name: names.join(" ") });
    }
  };
  walk(lowlight.highlight(language, text).children);
  return pieces;
}
