import { ComponentsContext, useComponentsContext, useDictionary, type ComponentProps } from "@blocknote/react";
import { useMemo } from "react";
import type { ReactElement, ReactNode } from "react";

export interface UploadOnlyProps {
  /** The type of the block the file panel inside is for. */
  type: string | undefined;
  children: ReactNode;
}

/** For video and audio, takes the "Embed" tab out of the file panel inside: only uploaded files play. */
export function UploadOnly({ type, children }: UploadOnlyProps): ReactElement {
  const Components = useComponentsContext();
  const { title } = useDictionary().file_panel.upload;
  const value = useMemo(() => {
    if (Components === undefined || (type !== "video" && type !== "audio")) return Components;
    const { FilePanel } = Components;
    const Root = (props: ComponentProps["FilePanel"]["Root"]): ReactElement => (
      <FilePanel.Root {...props} tabs={props.tabs.filter((tab) => tab.name === title)} />
    );
    return { ...Components, FilePanel: { ...FilePanel, Root } };
  }, [Components, type, title]);
  return <ComponentsContext.Provider value={value}>{children}</ComponentsContext.Provider>;
}
