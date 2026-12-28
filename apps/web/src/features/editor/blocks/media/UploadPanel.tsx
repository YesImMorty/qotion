import { FilePanel, UploadTab, useBlockNoteEditor, useComponentsContext, useDictionary, type FilePanelProps } from "@blocknote/react";
import { useState } from "react";
import type { ReactElement } from "react";
import { editorSchema } from "../../schema.ts";

/** The panel of an empty file block. Video and audio have no "Embed" tab: only uploaded files play. */
export function UploadPanel({ blockId }: FilePanelProps): ReactElement | null {
  const editor = useBlockNoteEditor(editorSchema);
  const type = editor.getBlock(blockId)?.type;
  return type === "video" || type === "audio" ? <UploadOnly blockId={blockId} /> : <FilePanel blockId={blockId} />;
}

function UploadOnly({ blockId }: FilePanelProps): ReactElement | null {
  const Components = useComponentsContext();
  const { title } = useDictionary().file_panel.upload;
  const [loading, setLoading] = useState(false);
  if (!Components) return null;
  return (
    <Components.FilePanel.Root
      className="bn-panel"
      defaultOpenTab={title}
      openTab={title}
      setOpenTab={() => undefined}
      tabs={[{ name: title, tabPanel: <UploadTab blockId={blockId} setLoading={setLoading} /> }]}
      loading={loading}
    />
  );
}
