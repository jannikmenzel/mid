const root = document.documentElement;

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-theme-toggle]")) {
  button.addEventListener("click", () => {
    const dark = !root.classList.contains("dark");
    root.classList.toggle("dark", dark);
    root.style.colorScheme = dark ? "dark" : "light";
    try {
      localStorage.setItem("theme", dark ? "dark" : "light");
    } catch {}
  });
}

for (const link of document.querySelectorAll<HTMLAnchorElement>("a[data-lang]")) {
  link.addEventListener("click", () => {
    try {
      localStorage.setItem("language", link.dataset.lang ?? "de");
    } catch {}
  });
}

const headers = document.querySelectorAll<HTMLElement>("[data-header]");
if (headers.length) {
  const update = () => headers.forEach((header) => header.toggleAttribute("data-scrolled", window.scrollY > 8));
  update();
  window.addEventListener("scroll", update, { passive: true });
}

const title = document.querySelector<HTMLElement>(`[data-title][lang="${root.lang}"]`)?.dataset.title;
if (title) document.title = title;
