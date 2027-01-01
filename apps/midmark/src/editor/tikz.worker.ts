import { renderTikz, startEngine, type Engine, type EngineUrls } from "./tikzEngine";

interface Job {
  id: number;
  source: string;
  urls: EngineUrls;
}

let engine: Promise<Engine> | null = null;

self.onmessage = async ({ data: { id, source, urls } }: MessageEvent<Job>) => {
  try {
    self.postMessage({ id, ...(await renderTikz(await (engine ??= startEngine(urls)), source)) });
  } catch (e) {
    self.postMessage({ id, failed: e instanceof Error ? e.message : String(e) });
  }
};
