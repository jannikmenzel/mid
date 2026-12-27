import { createContext, useContext } from "react";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { DataView } from "../components/DataView";

export const PageContext = createContext<string | null>(null);

function DatabaseBlock({ node, updateAttributes }: NodeViewProps) {
  const pageId = useContext(PageContext);
  return (
    <NodeViewWrapper contentEditable={false}>
      <DataView blockId={String(node.attrs.block)} pageId={pageId} onName={(name) => updateAttributes({ name })} />
    </NodeViewWrapper>
  );
}

export const databaseView = ReactNodeViewRenderer(DatabaseBlock, {
  className: "database",
  stopEvent: () => true,
  ignoreMutation: () => true,
});
