"use client";

import { useCallback, useEffect, useState } from "react";
import AppHeader from "@/components/AppHeader";
import AddTab from "./AddTab";
import DocList from "./DocList";
import DocViewer from "./DocViewer";
import { fetchTemplates, json } from "@/lib/docScanner/client";
import type { DocTemplate } from "@/lib/docScanner/types";

type Tab = "search" | "add" | "review";

// Supabase's free plan storage.
const STORAGE_LIMIT_BYTES = 1024 ** 3;

const TABS: { id: Tab; label: string }[] = [
  { id: "search", label: "Search" },
  { id: "add", label: "Add" },
  { id: "review", label: "Review" }
];

export default function DocScannerPage() {
  const [tab, setTab] = useState<Tab>("search");
  const [templates, setTemplates] = useState<DocTemplate[]>([]);
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [customer, setCustomer] = useState("");
  const [customers, setCustomers] = useState<string[]>([]);
  const [openDoc, setOpenDoc] = useState<number | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [reviewCount, setReviewCount] = useState(0);
  const [usedBytes, setUsedBytes] = useState<number | null>(null);
  const [admin, setAdmin] = useState(false);
  const [error, setError] = useState("");

  const loadTemplates = useCallback(() => {
    fetchTemplates()
      .then(setTemplates)
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load templates"));
  }, []);

  useEffect(loadTemplates, [loadTemplates]);

  useEffect(() => {
    fetch("/api/doc-scanner/admin")
      .then((res) => json<{ admin: boolean }>(res))
      .then((data) => setAdmin(data.admin))
      .catch(() => {
        // Documents stay view only.
      });
  }, []);

  useEffect(() => {
    fetch("/api/doc-scanner/docs?status=review")
      .then((res) => json<{ total: number }>(res))
      .then((data) => setReviewCount(data.total))
      .catch(() => {
        // Only the badge is missing.
      });
    fetch("/api/doc-scanner/customers")
      .then((res) => json<{ customers: string[] }>(res))
      .then((data) => setCustomers(data.customers))
      .catch(() => {
        // Only the suggestions are missing.
      });
    fetch("/api/doc-scanner/usage")
      .then((res) => json<{ bytes: number }>(res))
      .then((data) => setUsedBytes(data.bytes))
      .catch(() => {
        // Only the storage line is missing.
      });
  }, [refreshKey]);

  const changed = () => setRefreshKey((k) => k + 1);

  // Nothing is listed until there's something to look for.
  const searching = Boolean(query.trim() || from || to || customer.trim());

  const switchTab = (next: Tab) => {
    setTab(next);
    setOpenDoc(null);
  };

  return (
    <main className="page-shell page-shell-wide">
      <AppHeader title="Doc Scanner" />

      <div className="ds-tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className="ds-tab"
            onClick={() => switchTab(t.id)}
          >
            {t.label}
            {t.id === "review" && reviewCount > 0 && <span className="ds-count">{reviewCount}</span>}
          </button>
        ))}
      </div>

      {error && (
        <p className="helper-text" role="alert" style={{ color: "#a51620" }}>
          {error}
        </p>
      )}

      {openDoc !== null && (
        <DocViewer
          id={openDoc}
          templates={templates}
          onClose={() => setOpenDoc(null)}
          onChanged={changed}
          readOnly={tab === "search"}
          canEdit={admin}
        />
      )}

      {/* Lists stay mounted under an open document so their place isn't lost. */}
      <div hidden={openDoc !== null}>
        {tab === "search" && (
          <section className="panel">
            <label className="field">
              <span className="field-label">Search</span>
              <input
                className="control"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="SO number, customer ref, customer, item…"
                autoComplete="off"
              />
            </label>
            <div className="ds-filters">
              <label className="field">
                <span className="field-label">From</span>
                <input className="control" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">To</span>
                <input className="control" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
              </label>
              <label className="field ds-filters-wide">
                <span className="field-label">Customer</span>
                <input
                  className="control"
                  type="search"
                  list="ds-customers"
                  value={customer}
                  onChange={(e) => setCustomer(e.target.value)}
                  placeholder="Start typing a customer"
                  autoComplete="off"
                />
              </label>
              <datalist id="ds-customers">
                {customers.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            {searching ? (
              <div style={{ marginTop: 14 }}>
                <DocList
                  query={query}
                  from={from}
                  to={to}
                  customer={customer}
                  templates={templates}
                  refreshKey={refreshKey}
                  onOpen={setOpenDoc}
                  emptyText="Nothing found."
                />
                <button
                  type="button"
                  className="button button-secondary"
                  style={{ marginTop: 12 }}
                  onClick={() => {
                    setQuery("");
                    setFrom("");
                    setTo("");
                    setCustomer("");
                  }}
                >
                  Clear search
                </button>
              </div>
            ) : (
              <p className="helper-text" style={{ marginTop: 14 }}>
                Search, or pick dates or a customer, to see documents.
              </p>
            )}
          </section>
        )}

        {tab === "add" && (
          <>
            <AddTab templates={templates} onFiled={changed} onOpen={setOpenDoc} />
            {usedBytes !== null && (
              <p className="helper-text">
                {(usedBytes / 1024 ** 2).toFixed(1)} MB of 1 GB used (
                {Math.round((usedBytes / STORAGE_LIMIT_BYTES) * 100)}%)
              </p>
            )}
          </>
        )}

        {tab === "review" && (
          <section className="panel">
            <div className="section-heading">
              <div>
                <p className="section-kicker">Review</p>
                <h2>Documents to check</h2>
                <p>A field couldn&apos;t be read, or the document wasn&apos;t recognised. Open one, correct it and save.</p>
              </div>
            </div>
            <DocList
              status="review"
              templates={templates}
              refreshKey={refreshKey}
              onOpen={setOpenDoc}
              emptyText="Nothing to check."
            />
          </section>
        )}
      </div>
    </main>
  );
}
