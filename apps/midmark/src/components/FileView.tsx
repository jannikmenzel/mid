import { useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { Button, cx, ErrorNote, errorMessage, IconButton, t } from "@mid/ui";
import { drawPdf } from "../editor/pdf";
import { nameOf } from "../lib/places";
import "../editor/editor.css";

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", bmp: "image/bmp", avif: "image/avif", mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg", flac: "audio/flac", mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime" };

const endingOf = (path: string) => /\.([^.]+)$/.exec(path)?.[1].toLowerCase() ?? "";
export const kindOf = (path: string): "pdf" | "image" | "audio" | "video" | "other" => {
  const ending = endingOf(path);
  return ending === "pdf" ? "pdf" : ((MIME[ending]?.split("/")[0] as "image" | "audio" | "video" | undefined) ?? "other");
};

function Pdf({ path, page, read, framed, onError }: { path: string; page: number; read: (path: string) => Promise<ArrayBuffer>; framed: boolean; onError: (message: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => drawPdf(host.current!, () => read(path), page, (e) => onError(errorMessage(e))), [path, page]);
  return <div ref={host} data-selectable className={cx("pdf", framed ? "pdf-framed" : "pdf-full")} tabIndex={0} aria-label={nameOf(path)} />;
}

function useAddress(path: string, read: (path: string) => Promise<ArrayBuffer>, onError: (message: string) => void) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let address: string | null = null;
    let live = true;
    read(path).then(
      (data) => {
        if (!live) return;
        address = URL.createObjectURL(new Blob([data], { type: MIME[endingOf(path)] }));
        setUrl(address);
      },
      (e) => live && onError(errorMessage(e)),
    );
    return () => {
      live = false;
      if (address) URL.revokeObjectURL(address);
    };
  }, [path]);
  return url;
}

function Media({ path, width, read, onError }: { path: string; width: number | null; read: (path: string) => Promise<ArrayBuffer>; onError: (message: string) => void }) {
  const url = useAddress(path, read, onError);
  const kind = kindOf(path);
  if (!url) return <div className="h-24" />;
  if (kind === "audio") return <audio controls src={url} className="w-full" />;
  if (kind === "video") return <video controls src={url} className="max-h-[40rem] max-w-full rounded-[10px]" />;
  return <img src={url} alt={nameOf(path)} width={width ?? undefined} className="note-picture" />;
}

export function FileView({ path, page = 1, width = null, read, onOpen, framed = false }: { path: string; page?: number; width?: number | null; read: (path: string) => Promise<ArrayBuffer>; onOpen: () => void; framed?: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const kind = kindOf(path);
  if (error) return <ErrorNote message={error} />;
  if (kind === "other")
    return (
      <Button icon={<ExternalLink className="size-3.5" />} onClick={onOpen}>
        {nameOf(path)}
      </Button>
    );
  if (kind !== "pdf") return <Media path={path} width={width} read={read} onError={setError} />;
  return (
    <div className={framed ? "pane" : undefined}>
      {framed && (
        <div className="flex items-center gap-2 border-b border-line py-1 pr-1 pl-3 text-xs text-muted">
          <span className="min-w-0 flex-1 truncate">{nameOf(path)}</span>
          <IconButton size="sm" label={t("Open")} onClick={onOpen}>
            <ExternalLink className="size-3.5" />
          </IconButton>
        </div>
      )}
      <Pdf path={path} page={page} read={read} framed={framed} onError={setError} />
    </div>
  );
}
