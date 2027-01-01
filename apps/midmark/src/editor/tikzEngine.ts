import { dvi2html, tfmData } from "@prinsss/dvi2html";
import { Buffer } from "buffer";

const PAGES = 1100;
const NEWLINE = 10;

export interface Engine {
  core: Uint8Array;
  program: WebAssembly.Module;
  files: Map<string, Uint8Array>;
}

export interface EngineUrls {
  core: string;
  program: string;
  files: string;
}

interface Stream {
  name: string;
  bytes: Uint8Array;
  size: number;
  at: number;
  line: number;
  missing: boolean;
  ended: boolean;
  atLineEnd: boolean;
}

const encode = (text: string) => new TextEncoder().encode(text);
const ascii = (bytes: Uint8Array) => String.fromCharCode(...bytes);

function unpack(tar: Uint8Array): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  for (let at = 0; at + 512 <= tar.length && tar[at]; ) {
    const field = (from: number, length: number) => ascii(tar.subarray(at + from, at + from + length)).split("\0")[0];
    const size = parseInt(field(124, 12), 8) || 0;
    files.set(field(0, 100).replace(/^.*\//, ""), tar.subarray(at + 512, at + 512 + size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

async function load(url: string): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`No ${url}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  return new Uint8Array(await new Response(new Response(bytes).body!.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
}

export async function startEngine({ core, program, files }: EngineUrls): Promise<Engine> {
  const [memory, code, tar] = await Promise.all([core, program, files].map(load));
  return { core: memory, program: await WebAssembly.compile(code), files: unpack(tar) };
}

export function documentOf(source: string): string {
  const body = source
    .replace(/\u00a0|&nbsp;/g, " ")
    .replace(/^[ \t]*\\documentclass.*$/gm, "")
    .split("\n")
    .filter((line) => line.trim())
    .join("\n");
  return body.includes("\\begin{document}") ? body : `\\begin{document}\n${body}\n\\end{document}`;
}

function runTex({ core, program, files }: Engine, source: string): { dvi: Uint8Array; log: string } {
  const memory = new WebAssembly.Memory({ initial: PAGES, maximum: PAGES });
  const bytes = new Uint8Array(memory.buffer);
  const words = new Uint32Array(memory.buffer);
  bytes.set(core);
  const streams: Stream[] = [];
  const written = new Map<string, Stream>();

  const open = (name: string, content: Uint8Array | null) => {
    const stream: Stream = { name, bytes: content ?? new Uint8Array(0), size: content?.length ?? 0, at: 0, line: 0, missing: !content, ended: false, atLineEnd: false };
    return { stream, id: streams.push(stream) - 1 };
  };
  const nameAt = (length: number, pointer: number) =>
    ascii(bytes.subarray(pointer, pointer + length))
      .replace(/[\0 ]+$/, "")
      .replace(/^\{([^}]*)\}.*$/, "$1")
      .replace(/^"([^"]*)".*$/, "$1")
      .replace(/^\*?(?:TeXfonts:)?/, "");
  const contentOf = (name: string) => {
    if (name === "TTY:") return encode("\\nonstopmode\\input input.tex\n\\end\n");
    if (name === "input.tex") return encode(source);
    const earlier = written.get(name);
    if (earlier) return earlier.bytes.slice(0, earlier.size);
    if (name.endsWith(".tfm")) {
      try {
        return Uint8Array.from(tfmData(name.slice(0, -4)));
      } catch {
        return null;
      }
    }
    return files.get(name) ?? null;
  };
  const write = (id: number, data: Uint8Array) => {
    const stream = streams[id];
    if (!stream) return;
    if (stream.size + data.length > stream.bytes.length) {
      const larger = new Uint8Array((stream.size + data.length) * 2);
      larger.set(stream.bytes);
      stream.bytes = larger;
    }
    stream.bytes.set(data, stream.size);
    stream.size += data.length;
  };
  const now = new Date();

  const library = {
    printInteger: (id: number, value: number) => write(id, encode(String(value))),
    printChar: (id: number, value: number) => write(id, Uint8Array.of(value)),
    printString: (id: number, pointer: number) => write(id, bytes.slice(pointer + 1, pointer + 1 + bytes[pointer])),
    printNewline: (id: number) => write(id, Uint8Array.of(NEWLINE)),
    reset: (length: number, pointer: number) => {
      const name = nameAt(length, pointer);
      return open(name, contentOf(name)).id;
    },
    rewrite: (length: number, pointer: number) => {
      const name = nameAt(length, pointer);
      const { stream, id } = open(name, new Uint8Array(0));
      written.set(name, stream);
      return id;
    },
    inputln: (id: number, _skip: number, buffer: number, first: number, last: number) => {
      const stream = streams[id];
      const start = words[first >> 2];
      words[last >> 2] = start;
      if (stream.line >= stream.size) {
        stream.ended = true;
        return 0;
      }
      const found = stream.bytes.indexOf(NEWLINE, stream.line);
      const end = found < 0 || found > stream.size ? stream.size : found;
      const line = stream.bytes.subarray(stream.line, end);
      bytes.set(line, buffer + start);
      let length = line.length;
      while (length && (line[length - 1] === 32 || line[length - 1] === 13)) length--;
      words[last >> 2] = start + length;
      stream.line = end + 1;
      stream.atLineEnd = true;
      return 1;
    },
    get: (id: number, pointer: number, length: number) => {
      const stream = streams[id];
      if (stream.at >= stream.size) {
        bytes[pointer] = 0;
        stream.ended = stream.atLineEnd = true;
        return;
      }
      bytes.set(stream.bytes.subarray(stream.at, Math.min(stream.size, stream.at + length)), pointer);
      stream.atLineEnd = bytes[pointer] === NEWLINE || bytes[pointer] === 13;
      stream.at += length;
    },
    put: (id: number, pointer: number, length: number) => write(id, bytes.slice(pointer, pointer + length)),
    eof: (id: number) => Number(streams[id].ended),
    eoln: (id: number) => Number(streams[id].atLineEnd),
    erstat: (id: number) => Number(streams[id].missing),
    close: () => undefined,
    getCurrentMinutes: () => now.getHours() * 60 + now.getMinutes(),
    getCurrentDay: () => now.getDate(),
    getCurrentMonth: () => now.getMonth() + 1,
    getCurrentYear: () => now.getFullYear(),
    tex_final_end: () => undefined,
  };
  const { exports } = new WebAssembly.Instance(program, { library, env: { memory } });
  (exports.main as () => void)();
  const result = (name: string) => {
    const stream = written.get(name);
    return stream ? stream.bytes.slice(0, stream.size) : new Uint8Array(0);
  };
  return { dvi: result("input.dvi"), log: new TextDecoder().decode(result("input.log")) };
}

const firstError = (log: string) => /^! (.+)$/m.exec(log)?.[1].trim();

const escapeText = (html: string) => html.replace(/(<text [^>]*>)([^]*?)(?=<\/text>)/g, (_, tag, text) => tag + text.replace(/&(?!#\d+;)/g, "&amp;").replace(/</g, "&lt;"));

const RGB = "\\ifdefined\\selectcolormodel\\selectcolormodel{rgb}\\fi";

export async function renderTikz(engine: Engine, source: string): Promise<{ html: string; error?: string }> {
  const { dvi, log } = runTex(engine, documentOf(source).replace("\\begin{document}", () => `${RGB}\\begin{document}`));
  const error = firstError(log);
  let html = "";
  if (dvi.length) {
    async function* stream() {
      yield Buffer.from(dvi);
    }
    await dvi2html(stream(), { write: (chunk: unknown) => void (html += String(chunk)) } as never);
  }
  if (!html.includes("<svg")) throw new Error(error ?? "No picture");
  return { html: escapeText(html.replaceAll("&#173;", "&#172;")), error };
}
