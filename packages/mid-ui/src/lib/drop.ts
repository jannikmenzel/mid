export function guardDrops(editor: string) {
  const guard = (event: DragEvent) => {
    const field = event.target instanceof Element && event.target.closest(`input, textarea, ${editor}`);
    if (!field || event.dataTransfer?.types.includes("Files")) event.preventDefault();
  };
  window.addEventListener("dragover", guard);
  window.addEventListener("drop", guard);
}
