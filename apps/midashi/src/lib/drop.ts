export function guardDrops() {
  const guard = (event: DragEvent) => {
    const field = event.target instanceof Element && event.target.closest("input, textarea, .ProseMirror");
    if (!field || event.dataTransfer?.types.includes("Files")) event.preventDefault();
  };
  window.addEventListener("dragover", guard);
  window.addEventListener("drop", guard);
}
