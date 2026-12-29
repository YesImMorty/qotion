import { FileReplaceButton, useBlockNoteEditor, useEditorState } from "@blocknote/react";
import type { ReactElement } from "react";
import { editorSchema } from "../../schema.ts";
import { UploadOnly } from "./UploadOnly.tsx";

/** The selection toolbar's button that swaps a block's file. */
export function ReplaceButton(): ReactElement {
  const editor = useBlockNoteEditor(editorSchema);
  const type = useEditorState({ editor, selector: ({ editor: e }) => (e.getSelection()?.blocks[0] ?? e.getTextCursorPosition().block).type });
  return (
    <UploadOnly type={type}>
      <FileReplaceButton />
    </UploadOnly>
  );
}
