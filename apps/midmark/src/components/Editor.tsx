import { useEffect, useRef } from "react";
import type { EditorView } from "@codemirror/view";
import { AlignCenter, AlignLeft, AlignRight, ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, ArrowUpToLine, Trash2 } from "lucide-react";
import { dataChanged, errorMessage, t, useContextMenu, useToast, type MenuItem } from "@mid/ui";
import type { MouseEvent as ReactMouseEvent } from "react";
import { createEditor, setContext, setMode, type Spot } from "../editor/create";
import type { Names } from "../editor/complete";
import type { Mode, NoteContext } from "../editor/context";
import type { TableStep } from "../editor/table";
import { tableMenu } from "../editor/tableWidget";
import type { FormulaHelp } from "../editor/formulas";
import { api } from "../lib/api";
import { nameOf } from "../lib/places";
import "../editor/editor.css";

const STEPS: { step: TableStep; label: string; icon: typeof AlignLeft }[] = [
  { step: "row-above", label: t("Row above"), icon: ArrowUpToLine },
  { step: "row-below", label: t("Row below"), icon: ArrowDownToLine },
  { step: "column-left", label: t("Column left"), icon: ArrowLeftToLine },
  { step: "column-right", label: t("Column right"), icon: ArrowRightToLine },
  { step: "left", label: t("Align left"), icon: AlignLeft },
  { step: "center", label: t("Align center"), icon: AlignCenter },
  { step: "right", label: t("Align right"), icon: AlignRight },
  { step: "delete-row", label: t("Delete row"), icon: Trash2 },
  { step: "delete-column", label: t("Delete column"), icon: Trash2 },
];

export function Editor({ initial, mode, context, names, help, onChange, onReady }: { initial: string; mode: Mode; context: NoteContext; names: Names; help: FormulaHelp; onChange: (text: string) => void; onReady: (view: EditorView | null) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const toast = useToast();
  const menu = useContextMenu();
  const latest = useRef({ names, help, onChange });
  latest.current = { names, help, onChange };

  useEffect(() => {
    const onFiles = async (files: File[], target: EditorView, spot: Spot) => {
      for (const file of files) {
        try {
          const path = await api.addFile(file);
          if (target.dom.isConnected) target.dispatch({ changes: { from: spot.at, insert: `![[${nameOf(path)}]]\n` }, userEvent: "input.paste" });
        } catch (e) {
          toast.error(errorMessage(e));
        }
      }
      dataChanged();
    };
    const made = createEditor({
      parent: host.current!,
      text: initial,
      mode,
      context,
      label: t("Note text"),
      names: () => latest.current.names,
      help: () => latest.current.help,
      onChange: (text) => latest.current.onChange(text),
      onFiles: (files, target, spot) => void onFiles(files, target, spot),
    });
    view.current = made;
    onReady(made);
    return () => {
      onReady(null);
      view.current = null;
      made.destroy();
    };
  }, []);
  useEffect(() => void (view.current && setMode(view.current, mode)), [mode]);
  useEffect(() => void (view.current && setContext(view.current, context)), [context]);
  useEffect(() => {
    tableMenu.open = ({ event, step, remove, header }) => {
      const items: MenuItem[] = STEPS.filter((item) => !header || !["row-above", "delete-row"].includes(item.step)).map(({ step: kind, label, icon: Icon }) => ({ id: kind, label, icon: <Icon className="size-3.5" />, run: () => step(kind) }));
      menu(event as unknown as ReactMouseEvent, t("Table"), [...items, { id: "table", label: t("Delete table"), icon: <Trash2 className="size-3.5" />, danger: true, run: remove }]);
    };
    return () => void (tableMenu.open = null);
  }, [menu]);

  return <div ref={host} className="note" data-selectable />;
}
