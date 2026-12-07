"use client";

import { useCallback, useEffect, useState } from "react";
import AppHeader from "@/components/AppHeader";
import DocViewer from "@/app/doc-scanner/DocViewer";
import { fetchTemplates, json } from "@/lib/docScanner/client";
import type { DocRecord, DocTemplate } from "@/lib/docScanner/types";

type StatusFilter = "" | "indexed" | "review";

const formatDate = (iso: string | null) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IE", { day: "2-digit", month: "2-digit", year: "numeric" }) : "";

const formatSize = (bytes?: number) =>
  !bytes ? "" : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** Every document filed by the Doc Scanner, as a table with filters. */
export default function ScanSettingsPage() {
  const [templates, setTemplates] = useState<DocTemplate[]>([]);
  const [query, setQuery] = useState("");
  // A template id, "none" for documents no template recognised, or "" for all.
  const [type, setType] = useState("");
  const [status, setStatus] = useState<StatusFilter>("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [fieldFilters, setFieldFilters] = useState<Record<string, string>>({});
  const [docs, setDocs] = useState<DocRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [openDoc, setOpenDoc] = useState<number | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    fetchTemplates()
      .then(setTemplates)
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load templates"));
  }, []);

  const template = templates.find((t) => String(t.id) === type) ?? null;
  // A type's own fields get a column each; across all types there's one summary column.
  const columns = template?.fields ?? [];

  const load = useCallback(
    async (offset: number) => {
      const params = new URLSearchParams({ offset: String(offset) });
      if (query.trim()) params.set("q", query.trim());
      if (type) params.set("type", type);
      if (status) params.set("status", status);
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      for (const [key, value] of Object.entries(fieldFilters)) {
        if (value.trim()) params.set(`f_${key}`, value.trim());
      }
      return json<{ docs: DocRecord[]; total: number }>(await fetch(`/api/doc-scanner/docs?${params}`));
    },
    [query, type, status, from, to, fieldFilters]
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");

    // Wait for a pause in typing before searching.
    const timer = setTimeout(() => {
      load(0)
        .then((data) => {
          if (!active) return;
          setDocs(data.docs);
          setTotal(data.total);
        })
        .catch((err) => active && setError(err instanceof Error ? err.message : "Search failed"))
        .finally(() => active && setLoading(false));
    }, 250);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [load, refreshKey]);

  const more = async () => {
    setLoading(true);
    try {
      const data = await load(docs.length);
      setDocs((current) => [...current, ...data.docs]);
      setTotal(data.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed");
    } finally {
      setLoading(false);
    }
  };

  const changeType = (value: string) => {
    setType(value);
    setFieldFilters({});
  };

  const clearFilters = () => {
    setQuery("");
    changeType("");
    setStatus("");
    setFrom("");
    setTo("");
  };

  const summary = (doc: DocRecord) => {
    const own = templates.find((t) => t.id === doc.template_id);
    return (own?.fields ?? [])
      .filter((f) => f.kind !== "date" && doc.fields[f.key]?.value)
      .slice(0, 4)
      .map((f) => `${f.label}: ${doc.fields[f.key].value}`)
      .join(" · ");
  };

  const showField = (doc: DocRecord, key: string, kind: string) => {
    const value = doc.fields[key]?.value ?? "";
    return kind === "date" ? formatDate(value) || value : value;
  };

  return (
    <main className="page-shell page-shell-wide">
      <AppHeader title="Scan Settings" />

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
          onChanged={() => setRefreshKey((k) => k + 1)}
          readOnly
          canEdit
        />
      )}

      {/* The table stays mounted under an open document so its place isn't lost. */}
      <section className="panel" hidden={openDoc !== null}>
        <div className="section-heading">
          <div>
            <p className="section-kicker">Doc Scanner</p>
            <h2>All documents</h2>
            <p>Every uploaded document. Tap a row to open it.</p>
          </div>
        </div>

        <div className="ss-filters">
          <label className="field">
            <span className="field-label">Search</span>
            <input
              className="control"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Anything on the document…"
              autoComplete="off"
            />
          </label>
          <label className="field">
            <span className="field-label">Type</span>
            <select className="control" value={type} onChange={(e) => changeType(e.target.value)}>
              <option value="">All types</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
              <option value="none">Not recognised</option>
            </select>
          </label>
          <label className="field">
            <span className="field-label">Status</span>
            <select className="control" value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
              <option value="">All</option>
              <option value="indexed">Filed</option>
              <option value="review">Check</option>
            </select>
          </label>
          <label className="field">
            <span className="field-label">From</span>
            <input className="control" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">To</span>
            <input className="control" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          {columns
            .filter((f) => f.kind !== "date")
            .map((f) => (
              <label key={f.key} className="field">
                <span className="field-label">{f.label}</span>
                <input
                  className="control"
                  type="search"
                  value={fieldFilters[f.key] ?? ""}
                  onChange={(e) => setFieldFilters((current) => ({ ...current, [f.key]: e.target.value }))}
                  autoComplete="off"
                />
              </label>
            ))}
        </div>

        <div className="ss-count">
          <span>
            {loading ? "Loading…" : `${total} document${total === 1 ? "" : "s"}`}
            {docs.length < total && !loading ? ` (showing ${docs.length})` : ""}
          </span>
          <button type="button" className="button button-secondary" onClick={clearFilters}>
            Clear filters
          </button>
        </div>

        <div className="table-wrap">
          <table className="data-table ss-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Type</th>
                <th>Status</th>
                {template ? columns.map((f) => <th key={f.key}>{f.label}</th>) : <th>Details</th>}
                <th>File</th>
                <th>Pages</th>
                <th>Size</th>
                <th>Scanned</th>
              </tr>
            </thead>
            <tbody>
              {docs.map((doc) => (
                <tr key={doc.id} className="ss-row" onClick={() => setOpenDoc(doc.id)}>
                  <td>{formatDate(doc.doc_date)}</td>
                  <td>{doc.template_name ?? "Not recognised"}</td>
                  <td>
                    <span className={`ds-chip ${doc.status === "review" ? "ds-chip-review" : "ds-chip-ok"}`}>
                      {doc.status === "review" ? "Check" : "Filed"}
                    </span>
                  </td>
                  {template ? (
                    columns.map((f) => <td key={f.key}>{showField(doc, f.key, f.kind)}</td>)
                  ) : (
                    <td className="ss-left">{summary(doc)}</td>
                  )}
                  <td className="ss-left">{doc.file_name}</td>
                  <td>{doc.pages}</td>
                  <td>{formatSize(doc.file_size)}</td>
                  <td>{formatDate(doc.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!loading && docs.length === 0 && !error && <p className="empty-state">No documents match these filters.</p>}
        </div>

        {docs.length < total && !loading && (
          <button type="button" className="button button-secondary button-block" onClick={more} style={{ marginTop: 12 }}>
            Show more ({total - docs.length} left)
          </button>
        )}
      </section>
    </main>
  );
}
