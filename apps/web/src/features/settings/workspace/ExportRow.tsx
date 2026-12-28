import { useState, type ReactElement } from "react";
import { downloadExport } from "../../../common/files/downloadExport.ts";
import { useAccount } from "../../account/index.ts";
import { useOfflineStore } from "../../offline/index.ts";
import { SettingRow } from "../SettingRow.tsx";

/** Every member may export: the archive holds only what they can open. */
export function ExportRow(): ReactElement {
  const { accountIndex, userId, workspace } = useAccount();
  const online = useOfflineStore((s) => s.online);
  const [busy, setBusy] = useState(false);

  async function run(): Promise<void> {
    setBusy(true);
    await downloadExport(`/api/v1/workspaces/${workspace.id}/export`, { account: accountIndex, userId });
    setBusy(false);
  }

  return (
    <SettingRow label="Export" description="Download every page you can open here as Markdown, with its files. Databases become CSV.">
      <button type="button" className="settings-btn" disabled={busy || !online} onClick={() => void run()}>
        {busy ? "Exporting…" : "Export as Markdown"}
      </button>
    </SettingRow>
  );
}
