"use client";

import { useState } from "react";

/**
 * Sits next to a Pallet ID box: a click takes the next pallet ID from the
 * shared sequence (ABD529, ABD532...) and hands it to `onPick`.
 */
export default function NewPalletIdButton({
  onPick,
  compact = false
}: {
  onPick: (palletId: string) => void;
  /** A narrow "New" for table rows instead of "New ID". */
  compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handleClick = async () => {
    if (busy) return;

    setBusy(true);
    setError("");

    try {
      const res = await fetch("/api/next-pallet-id", { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.palletId) throw new Error(data.error || "Could not get a new pallet ID");
      onPick(data.palletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not get a new pallet ID");
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={busy}
      title={error || "Use the next pallet ID from the list"}
      aria-label="Use the next pallet ID from the list"
      className="button button-secondary"
      style={{
        flex: "0 0 auto",
        whiteSpace: "nowrap",
        ...(compact ? { padding: "0 10px", minHeight: 0 } : {}),
        ...(error ? { color: "#a51620" } : {})
      }}
    >
      {busy ? "…" : error ? "Retry" : compact ? "New" : "New ID"}
    </button>
  );
}
