import { FilePanel, useBlockNoteEditor, type FilePanelProps } from "@blocknote/react";
import type { ReactElement } from "react";
import { editorSchema } from "../../schema.ts";
import { UploadOnly } from "./UploadOnly.tsx";

/** The panel of an empty file block. */
export function UploadPanel({ blockId }: FilePanelProps): ReactElement {
  const editor = useBlockNoteEditor(editorSchema);
  return (
    <UploadOnly type={editor.getBlock(blockId)?.type}>
      <FilePanel blockId={blockId} />
    </UploadOnly>
  );
}
