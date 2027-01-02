export interface Part {
  letter: string;
  from: number;
  to: number;
}

const PART = /^((?:[ \t]*> ?)?)((?:\*\*)?\(?([a-z])\)(?:\*\*)?)([ \t]+|$)/;

export function partOf(line: string): Part | null {
  const found = PART.exec(line);
  return found && { letter: found[3], from: found[1].length, to: found[0].length };
}
