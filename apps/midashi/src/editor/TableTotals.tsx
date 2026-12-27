import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/core";
import { t, useFloatingPanel } from "@mid/ui";
import { FormulaSheet, totalItems, type TotalInput } from "../components/Totals";
import { PopList } from "../components/PopList";
import { setTotal } from "./move";
import { columnsFor, readColumns } from "./totals";

interface Spot {
  pos: number;
  column: number;
}

function inputOf(editor: Editor, { pos, column }: Spot): { input: TotalInput; name: string } | null {
  const table = editor.state.doc.nodeAt(pos);
  if (table?.type.name !== "table") return null;
  const { list, cells, rows } = readColumns(table);
  const own = list[column];
  if (!own) return null;
  const fields = list.map(({ name }, at) => ({ id: at === column ? "" : name, name }));
  return { name: own.name, input: { formula: own.total, sort: own.sort, own: fields[column], fields, columns: columnsFor(list, cells, column), rows } };
}

export function TableTotals({ editor }: { editor: Editor }) {
  const [spot, setSpot] = useState<Spot | null>(null);
  const [editing, setEditing] = useState<Spot | null>(null);
  const popover = useFloatingPanel(330, 200);
  const { show } = popover;
  useEffect(() => {
    const { dom } = editor.view;
    const onClick = (e: MouseEvent) => {
      const button = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-total]:not(th)") : null;
      const body = button?.closest("table")?.querySelector("tbody");
      if (!button || !body || !dom.contains(button)) return;
      e.preventDefault();
      const pos = editor.view.posAtDOM(body, 0) - 1;
      const next = { pos, column: Number(button.dataset.total) };
      const box = button.getBoundingClientRect();
      setSpot(next);
      show({ x: box.left, y: box.bottom, title: inputOf(editor, next)?.name });
    };
    dom.addEventListener("click", onClick);
    return () => dom.removeEventListener("click", onClick);
  }, [editor]);
  const found = spot && popover.open ? inputOf(editor, spot) : null;
  const sheet = editing ? inputOf(editor, editing) : null;
  return (
    <>
      {popover.panel(
        found && spot ? (
          <PopList
            items={totalItems(
              found.input,
              (formula) => (popover.hide(), setTotal(editor, spot.pos, spot.column, formula)),
              () => (popover.hide(), setEditing(spot)),
            )}
            search={false}
          />
        ) : null,
      )}
      {sheet && editing && <FormulaSheet title={`${t("Formula")}: ${sheet.name}`} input={sheet.input} onSave={(formula) => setTotal(editor, editing.pos, editing.column, formula)} onClose={() => setEditing(null)} />}
    </>
  );
}
