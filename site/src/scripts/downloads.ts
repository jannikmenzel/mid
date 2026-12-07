import { parseRelease } from "../lib/downloads";
import { detectOs } from "../lib/platform";

function formatDate(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString(document.documentElement.lang, {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

async function load(root: HTMLElement) {
  const { slug, name } = root.dataset;
  if (!slug || !name) return;

  const os = detectOs(navigator.userAgent, navigator.maxTouchPoints);
  if (os) root.querySelector(`[data-os="${os}"]`)?.setAttribute("data-detected", "");

  root.dataset.state = "loading";
  let release = null;
  try {
    const response = await fetch(`/${slug}/latest.json`, { cache: "no-cache" });
    if (response.ok) release = parseRelease(name, await response.json());
  } catch {}
  if (!release) {
    root.dataset.state = "fallback";
    return;
  }

  for (const link of root.querySelectorAll<HTMLAnchorElement>("[data-variant]")) {
    const download = release.downloads.find((d) => d.variant === link.dataset.variant);
    if (download) {
      link.href = download.url;
      link.title = download.file;
    } else {
      link.hidden = true;
    }
  }
  for (const group of root.querySelectorAll<HTMLElement>("[data-alternatives]")) {
    group.hidden = !group.querySelector("[data-variant]:not([hidden])");
  }
  for (const card of root.querySelectorAll<HTMLElement>("[data-os]")) {
    card.hidden = !card.querySelector("[data-variant]:not([hidden])");
  }

  root.querySelector("[data-version]")!.textContent = release.version;
  if (release.date) {
    const time = root.querySelector<HTMLTimeElement>("[data-date]")!;
    time.dateTime = release.date;
    time.textContent = formatDate(release.date);
    root.querySelector("[data-date-wrap]")?.classList.remove("hidden");
  }
  root.dataset.state = "ready";
}

function support(root: HTMLElement) {
  const dialog = root.querySelector<HTMLDialogElement>("[data-support]");
  if (!dialog) return;
  for (const link of root.querySelectorAll<HTMLAnchorElement>("[data-variant]")) {
    link.addEventListener("click", () => {
      if (root.dataset.state === "ready") dialog.showModal();
    });
  }
  for (const button of dialog.querySelectorAll("[data-close]")) {
    button.addEventListener("click", () => dialog.close());
  }
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
}

for (const root of document.querySelectorAll<HTMLElement>("[data-downloads]")) {
  support(root);
  load(root);
}
