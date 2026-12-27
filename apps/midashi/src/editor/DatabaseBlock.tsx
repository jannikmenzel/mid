import { createContext, useContext } from "react";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useDataChanged, useQuery } from "@mid/ui";
import { DataView } from "../components/DataView";
import { PageIcon } from "../components/PageIcon";
import { queries } from "../lib/queries";

export const PageContext = createContext<string | null>(null);

function Placeholder({ block, onName }: { block: string; onName: (name: string) => void }) {
  const views = useQuery(queries.views(null, block));
  const types = useQuery(queries.types());
  useDataChanged(() => {
    void views.reload();
    void types.reload();
  });
  if (!views.data || !types.data) return null;
  const type = types.data.find((kind) => views.data?.some((view) => view.type_id === kind.id));
  if (!type) return <DataView blockId={block} onName={onName} />;
  return (
    <div className="flex h-8 items-center gap-2 text-body font-medium touch:h-10">
      <PageIcon icon={type.icon} />
      <span className="truncate">{type.name}</span>
    </div>
  );
}

function DatabaseBlock({ node, updateAttributes }: NodeViewProps) {
  const pageId = useContext(PageContext);
  const block = String(node.attrs.block);
  const rename = (name: string) => updateAttributes({ name });
  return (
    <NodeViewWrapper contentEditable={false} tabIndex={-1} className="outline-none!">
      {pageId ? <DataView blockId={block} pageId={pageId} onName={rename} /> : <Placeholder block={block} onName={rename} />}
    </NodeViewWrapper>
  );
}

export const databaseView = ReactNodeViewRenderer(DatabaseBlock, {
  className: "database",
  stopEvent: () => true,
  ignoreMutation: () => true,
});
