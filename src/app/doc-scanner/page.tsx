"use client";

import { useCallback, useEffect, useState } from "react";
import AppHeader from "@/components/AppHeader";
import AddTab from "./AddTab";
import CorrectionsTab from "./CorrectionsTab";
import DocList from "./DocList";
import DocViewer from "./DocViewer";
import { fetchTemplates, json } from "@/lib/docScanner/client";
import type { DocTemplate } from "@/lib/docScanner/types";

type Mode = "add" | "certs" | "sales";
type Tab = "add" | "review" | "corrections";

// Supabase's free plan storage.
const STORAGE_LIMIT_BYTES = 1024 ** 3;

// Certs lists documents filed under a template named CERT..., Sales under SALES...;
// documents no template recognised show in both.
const MODES: { id: Mode; label: string }[] = [
  { id: "add", label: "Add" },
  { id: "certs", label: "Certs" },
  { id: "sales", label: "Sales" }
];

const TABS: { id: Tab; label: string }[] = [
  { id: "add", label: "Add" },
  { id: "review", label: "Review" },
  { id: "corrections", label: "Corrections" }
];

// Certs are found by these fields alone, each suggesting the values already read.
// Heat numbers are too many to list, so they're only suggested once typing starts.
const CERT_FILTERS = [
  { key: "heat_number", label: "Heat Number", typeAhead: true },
  { key: "size", label: "Size", typeAhead: false },
  { key: "finish", label: "Finish", typeAhead: false }
];

/** The values to suggest for what's typed so far. */
const suggestions = (values: string[], typed: string, typeAhead: boolean) => {
  if (!typeAhead) return values;
  const part = typed.trim().toLowerCase();
  return part ? values.filter((v) => v.toLowerCase().includes(part)) : [];
};

const NO_CERT_FILTERS: Record<string, string> = Object.fromEntries(CERT_FILTERS.map((f) => [f.key, ""]));

// The mode lives in the URL hash so the phone's back button returns to the three buttons.
const readMode = (): Mode | null => {
  const hash = window.location.hash.slice(1);
  return MODES.some((m) => m.id === hash) ? (hash as Mode) : null;
};

export default function DocScannerPage() {
  const [mode, setMode] = useState<Mode | null>(null);
  const [tab, setTab] = useState<Tab>("add");
  const [templates, setTemplates] = useState<DocTemplate[]>([]);
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [customer, setCustomer] = useState("");
  const [customers, setCustomers] = useState<string[]>([]);
  const [certFilters, setCertFilters] = useState(NO_CERT_FILTERS);
  const [certValues, setCertValues] = useState<Record<string, string[]>>({});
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

  // Templates made or deleted in another tab (eg Admin) are picked up on coming back to this one.
  useEffect(() => {
    window.addEventListener("focus", loadTemplates);
    return () => window.removeEventListener("focus", loadTemplates);
  }, [loadTemplates]);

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

  useEffect(() => {
    if (mode !== "certs") return;
    for (const { key } of CERT_FILTERS) {
      fetch(`/api/doc-scanner/values?field=${key}`)
        .then((res) => json<{ values: string[] }>(res))
        .then((data) => setCertValues((prev) => ({ ...prev, [key]: data.values })))
        .catch(() => {
          // Only the suggestions are missing.
        });
    }
  }, [mode, refreshKey]);

  useEffect(() => {
    const sync = () => {
      setMode(readMode());
      setOpenDoc(null);
    };
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  const chooseMode = (next: Mode) => {
    setQuery("");
    setFrom("");
    setTo("");
    setCustomer("");
    setCertFilters(NO_CERT_FILTERS);
    setTab("add");
    window.history.pushState(null, "", `#${next}`);
    setMode(next);
  };

  const goBack = () => {
    if (readMode()) window.history.back();
  };

  const changed = () => setRefreshKey((k) => k + 1);

  // Nothing is listed until there's something to look for.
  const searching = Boolean(query.trim() || from || to || customer.trim());
  const certSearching = Boolean(query.trim()) || Object.values(certFilters).some((v) => v.trim());

  const switchTab = (next: Tab) => {
    setTab(next);
    setOpenDoc(null);
  };

  return (
    <main className="page-shell page-shell-wide">
      <AppHeader title="Doc Scanner" />

      {mode === null && (
        <div className="ds-modes">
          {MODES.map((m) => (
            <button key={m.id} type="button" className="ds-mode" onClick={() => chooseMode(m.id)}>
              {m.label}
              {m.id === "add" && reviewCount > 0 && <span className="ds-count">{reviewCount}</span>}
            </button>
          ))}
        </div>
      )}

      {mode !== null && (
        <div className="ds-mode-bar">
          <button type="button" className="button button-secondary" onClick={goBack}>
            ← Back
          </button>
          <h2>{MODES.find((m) => m.id === mode)?.label}</h2>
        </div>
      )}

      {mode === "add" && (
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
      )}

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
          readOnly={mode !== "add"}
          canEdit={admin}
        />
      )}

      {/* Lists stay mounted under an open document so their place isn't lost. */}
      <div hidden={openDoc !== null}>
        {mode === "certs" && (
          <section className="panel">
            <label className="field">
              <span className="field-label">Search</span>
              <input
                className="control"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Anything printed on the cert…"
                autoComplete="off"
              />
            </label>
            <div className="ds-filters">
              {CERT_FILTERS.map((f) => (
                <label key={f.key} className="field">
                  <span className="field-label">{f.label}</span>
                  <input
                    className={f.typeAhead ? "control ds-type-ahead" : "control"}
                    type="search"
                    list={`ds-cert-${f.key}`}
                    value={certFilters[f.key]}
                    onChange={(e) => setCertFilters((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    placeholder={`Start typing a ${f.label.toLowerCase()}`}
                    autoComplete="off"
                  />
                  <datalist id={`ds-cert-${f.key}`}>
                    {suggestions(certValues[f.key] ?? [], certFilters[f.key], f.typeAhead).map((v) => (
                      <option key={v} value={v} />
                    ))}
                  </datalist>
                </label>
              ))}
            </div>
            {certSearching ? (
              <div style={{ marginTop: 14 }}>
                <DocList
                  kind="certs"
                  query={query}
                  fieldFilters={certFilters}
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
                    setCertFilters(NO_CERT_FILTERS);
                  }}
                >
                  Clear search
                </button>
              </div>
            ) : (
              <p className="helper-text" style={{ marginTop: 14 }}>
                Search, or pick a heat number, size or finish, to see certs.
              </p>
            )}
          </section>
        )}

        {mode === "sales" && (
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
                  kind="sales"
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

        {mode === "add" && tab === "add" && (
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

        {mode === "add" && tab === "review" && (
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

        {mode === "add" && tab === "corrections" && (
          <CorrectionsTab templates={templates} refreshKey={refreshKey} canDelete={admin} onOpen={setOpenDoc} />
        )}
      </div>
    </main>
  );
}
