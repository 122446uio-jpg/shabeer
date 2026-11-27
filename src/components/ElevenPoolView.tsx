import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import type { ElevenPoolSummary } from "../shared/catalog";

interface ElevenPoolViewProps {
  pool: ElevenPoolSummary | null;
  voicesCount?: number;
  clonedVoicesCount?: number;
  onPoolChange: (next: ElevenPoolSummary) => void;
  onNotify: (msg: string, type?: "info" | "success" | "error") => void;
}

const STATUS_STYLE: Record<
  "active" | "low_credits" | "exhausted" | "error",
  { label: string; cls: string }
> = {
  active: {
    label: "Active",
    cls: "text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900",
  },
  low_credits: {
    label: "Low Credits",
    cls: "text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900",
  },
  exhausted: {
    label: "Exhausted",
    cls: "text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700",
  },
  error: {
    label: "Error",
    cls: "text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-900",
  },
};

function formatCredits(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "—";
  return n.toLocaleString("en-US");
}

export function ElevenPoolView({
  pool,
  voicesCount = 0,
  clonedVoicesCount = 0,
  onPoolChange,
  onNotify,
}: ElevenPoolViewProps) {
  const [bulkText, setBulkText] = useState("");
  const [defaultCredits, setDefaultCredits] = useState(800_000);
  const [importing, setImporting] = useState(false);

  const [baseUrl, setBaseUrl] = useState(pool?.baseUrl || "https://elevenlabsofficial.com");
  const [stockPath, setStockPath] = useState(pool?.stockEndpointPath || "/api/stock/download");
  const [savingConfig, setSavingConfig] = useState(false);

  useEffect(() => {
    if (pool?.baseUrl) setBaseUrl(pool.baseUrl);
    if (pool?.stockEndpointPath) setStockPath(pool.stockEndpointPath);
  }, [pool?.baseUrl, pool?.stockEndpointPath]);

  const [syncingAll, setSyncingAll] = useState(false);
  const [busyAccountId, setBusyAccountId] = useState<string | null>(null);
  const [pruning, setPruning] = useState(false);
  const [filterStatus, setFilterStatus] = useState<"all" | "active" | "exhausted" | "error">("all");

  const parsedLineCount = useMemo(() => {
    return bulkText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length >= 8 && !l.startsWith("#")).length;
  }, [bulkText]);

  const filteredAccounts = useMemo(() => {
    const list = pool?.accounts || [];
    if (filterStatus === "all") return list;
    if (filterStatus === "active") {
      return list.filter((a) => a.status === "active" || a.status === "low_credits");
    }
    return list.filter((a) => a.status === filterStatus);
  }, [pool, filterStatus]);

  const handleBulkImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkText.trim()) return;
    setImporting(true);
    try {
      const res = await fetch("/api/eleven-pool/bulk-import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rawText: bulkText, defaultCredits }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Import failed");
      onPoolChange(data.pool);
      setBulkText("");
      onNotify(
        `Added ${data.added} account${data.added === 1 ? "" : "s"} (${data.duplicates} duplicate skipped). Total pool: ${data.total}.`,
        "success"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not import accounts", "error");
    } finally {
      setImporting(false);
    }
  };

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      setBulkText((prev) => (prev.trim() ? `${prev.trim()}\n${text.trim()}` : text.trim()));
      onNotify(`Loaded keys from ${file.name}. Click Import Accounts to add them.`, "info");
    } catch {
      onNotify("Could not read selected file.", "error");
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    try {
      const res = await fetch("/api/eleven-pool/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseUrl, stockEndpointPath: stockPath }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save endpoint settings");
      onPoolChange(data.pool);
      onNotify("ElevenLabsOfficial endpoint settings saved.", "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Config save failed", "error");
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSyncCredits = async (accountId?: string) => {
    if (accountId) setBusyAccountId(accountId);
    else setSyncingAll(true);
    try {
      const res = await fetch("/api/eleven-pool/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(accountId ? { accountId } : {}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Credit sync failed");
      onPoolChange(data.pool);
      onNotify(accountId ? "Account credits synced." : "Synced credits across pool.", "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not sync credits", "error");
    } finally {
      setSyncingAll(false);
      setBusyAccountId(null);
    }
  };

  const handleResetAccount = async (id: string) => {
    setBusyAccountId(id);
    try {
      const res = await fetch(`/api/eleven-pool/accounts/${encodeURIComponent(id)}/reset`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Reset failed");
      onPoolChange(data.pool);
      onNotify("Account reactivated.", "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not reset account", "error");
    } finally {
      setBusyAccountId(null);
    }
  };

  const handleDeleteAccount = async (id: string) => {
    setBusyAccountId(id);
    try {
      const res = await fetch(`/api/eleven-pool/accounts/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Delete failed");
      onPoolChange(data.pool);
      onNotify("Account removed from pool.", "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not remove account", "error");
    } finally {
      setBusyAccountId(null);
    }
  };

  const handlePruneExhausted = async () => {
    setPruning(true);
    try {
      const res = await fetch("/api/eleven-pool/exhausted", { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Prune failed");
      onPoolChange(data.pool);
      onNotify(`Removed ${data.removed} exhausted/error account${data.removed === 1 ? "" : "s"}.`, "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not prune accounts", "error");
    } finally {
      setPruning(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Summary Metrics Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Pool Accounts
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {pool?.totalAccounts ?? 0}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Supports up to 200 rotating keys
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Active &amp; Ready
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {pool?.activeAccounts ?? 0}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Auto-switches when quota runs out
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Combined Credits
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-blue-600 dark:text-blue-400">
            {formatCredits(pool?.totalCreditsRemaining ?? 0)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Shared across TTS &amp; Stock Downloader
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Synced &amp; Cloned Voices
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {voicesCount}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {clonedVoicesCount} custom cloned · {(pool?.exhaustedAccounts ?? 0) + (pool?.errorAccounts ?? 0)} exhausted/err
          </div>
        </div>
      </section>

      {/* Bulk Import & Endpoint Settings */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Bulk Import ElevenLabsOfficial Accounts (50–60+ Keys)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Paste one API key per line (or <span className="font-mono">Label | API_KEY</span>). Keys are encrypted with AES-256-GCM on the server and never sent back to the browser.
              </p>
            </div>
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap">
              <Upload className="w-3.5 h-3.5" />
              Load .txt / .csv
              <input
                type="file"
                accept=".txt,.csv"
                className="hidden"
                onChange={(e) => handleFileUpload(e.target.files?.[0])}
              />
            </label>
          </div>

          <form onSubmit={handleBulkImport} className="space-y-3">
            <textarea
              rows={7}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder={"Paste 50-60 keys, one per line:\nAccount 01 | sk_xxxxxxxxxxxxxxxxxxxxxxxx\nAccount 02 | sk_yyyyyyyyyyyyyyyyyyyyyyyy\nsk_zzzzzzzzzzzzzzzzzzzzzzzz"}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />

            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Starting Credits per Account
                </label>
                <input
                  type="number"
                  min={1000}
                  max={50000000}
                  step={10000}
                  value={defaultCredits}
                  onChange={(e) => setDefaultCredits(Number(e.target.value) || 800_000)}
                  className="w-44 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex items-center gap-3">
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {parsedLineCount} {parsedLineCount === 1 ? "key" : "keys"} detected
                </span>
                <button
                  type="submit"
                  disabled={importing || parsedLineCount === 0}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white transition-colors whitespace-nowrap"
                >
                  {importing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <KeyRound className="w-3.5 h-3.5" />
                  )}
                  Import Accounts
                </button>
              </div>
            </div>
          </form>
        </section>

        {/* Provider Endpoint Config & Pool Actions */}
        <section className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Provider Endpoint &amp; Sync
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Defaults to <span className="font-mono">https://elevenlabsofficial.com</span>. Adjust if your reseller portal uses a custom subdomain or stock endpoint path.
            </p>
          </div>

          <form onSubmit={handleSaveConfig} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                ElevenLabsOfficial Base URL
              </label>
              <input
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://elevenlabsofficial.com"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Stock Downloader API Path
              </label>
              <input
                type="text"
                value={stockPath}
                onChange={(e) => setStockPath(e.target.value)}
                placeholder="/api/stock/download"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>

            <button
              type="submit"
              disabled={savingConfig}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-50"
            >
              {savingConfig ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              Save Endpoint
            </button>
          </form>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={syncingAll || (pool?.totalAccounts ?? 0) === 0}
              onClick={() => handleSyncCredits()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
            >
              {syncingAll ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              Sync Live Credits
            </button>

            <button
              type="button"
              disabled={
                pruning ||
                ((pool?.exhaustedAccounts ?? 0) + (pool?.errorAccounts ?? 0) === 0)
              }
              onClick={handlePruneExhausted}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/70 disabled:opacity-50"
            >
              {pruning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
              Remove Exhausted
            </button>
          </div>
        </section>
      </div>

      {/* Accounts Table */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Pool Roster ({filteredAccounts.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Accounts are balanced automatically by highest remaining credits and least recent usage.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            {(
              [
                { id: "all", label: "All" },
                { id: "active", label: "Active" },
                { id: "exhausted", label: "Exhausted" },
                { id: "error", label: "Errors" },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterStatus(f.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                  filterStatus === f.id
                    ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm"
                    : "text-slate-600 dark:text-slate-400"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {filteredAccounts.length === 0 ? (
          <div className="p-10 text-center">
            <CheckCircle2 className="w-7 h-7 text-slate-300 dark:text-slate-700 mx-auto mb-2" />
            <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
              {pool && pool.totalAccounts > 0
                ? "No accounts match this filter"
                : "No ElevenLabsOfficial accounts added yet"}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Paste your 50–60 ElevenLabsOfficial API keys above to enable high-volume voiceovers and Stock Video downloads.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4 font-semibold">Account</th>
                  <th className="py-2.5 px-4 font-semibold">Masked Key</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Credits Left</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Requests</th>
                  <th className="py-2.5 px-4 font-semibold">Status</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredAccounts.map((acc) => {
                  const st = STATUS_STYLE[acc.status];
                  const isBusy = busyAccountId === acc.id;
                  return (
                    <tr
                      key={acc.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {acc.label}
                        </div>
                        {acc.lastError && (
                          <div className="text-[11px] text-red-600 dark:text-red-400 truncate max-w-xs">
                            {acc.lastError}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-400">
                        {acc.maskedKey}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-900 dark:text-slate-100">
                        {formatCredits(acc.creditsRemaining)}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-600 dark:text-slate-400">
                        {acc.requestsCount}
                      </td>
                      <td className="py-2.5 px-4">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${st.cls}`}
                        >
                          {st.label}
                        </span>
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleSyncCredits(acc.id)}
                            title="Sync live credits"
                            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="w-3.5 h-3.5" />
                            )}
                          </button>
                          {acc.status !== "active" && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleResetAccount(acc.id)}
                              title="Reactivate account"
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDeleteAccount(acc.id)}
                            title="Delete account"
                            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
