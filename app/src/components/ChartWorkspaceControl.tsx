import { useEffect, useRef, useState } from "react";
import {
  chooseAccountDirectory,
  requestAccountDirectoryPermission,
  downloadActiveAccountJson,
  importChartWorkspaceText,
  initializeChartWorkspace,
  saveChartWorkspaceNow,
  useChartWorkspace,
} from "./chartWorkspace";

export default function ChartWorkspaceControl() {
  const workspace = useChartWorkspace();
  const importInputRef = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState("");

  useEffect(() => {
    void initializeChartWorkspace();
  }, []);

  const connectOrSave = () => {
    if (workspace.status === "permission-required" && workspace.mode === "directory") {
      void requestAccountDirectoryPermission();
    } else if (workspace.status === "error" && workspace.mode === "directory" && workspace.data) {
      void saveChartWorkspaceNow();
    } else {
      void chooseAccountDirectory();
    }
  };

  const statusLabel = workspace.status === "saving"
    ? "Saving account JSONs…"
    : workspace.status === "permission-required"
      ? "Reconnect to folder"
      : workspace.status === "error"
        ? "Save error"
        : workspace.mode === "directory"
          ? `${workspace.data?.accounts.length ?? 0} account JSONs`
          : workspace.mode === "file"
            ? workspace.data
              ? "Saved to legacy file"
              : "File not loaded — reconnect"
            : workspace.mode === "memory"
              ? "In memory — export to keep changes"
              : !workspace.supportsDirectoryAccess
                ? "Folder saving unavailable — use import/export"
                : "Connect a folder for account JSONs";

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    setImportError("");
    try {
      await importChartWorkspaceText(await file.text());
    } catch (error) {
      setImportError(error instanceof Error ? error.message : "Could not import this account/workspace JSON file.");
    }
  };

  return (
    <div
      className="chart-workspace-control"
      onPointerDown={(event) => event.stopPropagation()}
      title={workspace.error ?? importError ?? "Connect a folder to create and automatically save one JSON file per account. Browser permission may need to be granted again after a reload."}
    >
      <button
        type="button"
        className="chart-zoom-btn chart-workspace-connect"
        onClick={connectOrSave}
        disabled={!workspace.supportsDirectoryAccess && workspace.mode !== "directory"}
        title={workspace.mode === "directory" && workspace.status !== "error" ? "Choose a different account JSON folder" : "Connect or retry account JSON folder"}
        aria-label={workspace.mode === "directory" ? "Change account JSON folder" : "Connect account JSON folder"}
      >
        {workspace.mode === "directory"
          ? `▣ ${workspace.directoryName ?? "Accounts"}`
          : workspace.status === "connecting"
            ? "Connecting…"
            : "▣ JSON folder"}
      </button>
      <button
        type="button"
        className="chart-zoom-btn chart-workspace-action"
        onClick={downloadActiveAccountJson}
        title="Export the active account and its chart profile as JSON"
        aria-label="Export active account JSON"
      >
        ↓
      </button>
      <button
        type="button"
        className="chart-zoom-btn chart-workspace-action"
        onClick={() => importInputRef.current?.click()}
        title="Import an account JSON or legacy chart workspace JSON file"
        aria-label="Import account or workspace JSON"
      >
        ↑
      </button>
      <input
        ref={importInputRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(event) => {
          void importFile(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      <span className={`chart-workspace-status is-${workspace.status}`} aria-live="polite">
        {statusLabel}
      </span>
      {(workspace.error || importError) && (
        <span className="chart-workspace-error" role="alert">
          {importError || workspace.error}
        </span>
      )}
    </div>
  );
}
