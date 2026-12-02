"use client";

import { useCallback, useEffect, useState } from "react";
import { json } from "@/lib/docScanner/client";
import type { DocRecord, DocTemplate } from "@/lib/docScanner/types";

type DocListProps = {
  /** Only documents filed under a CERT... or SALES... template, plus unrecognised ones. */
  kind?: "certs" | "sales";
  query?: string;
  /** yyyy-mm-dd, either end optional. */
  from?: string;
  to?: string;
  customer?: string;
  /** Field key -> part of the value read into it. */
  fieldFilters?: Record<string, string>;
  status?: "review";
  templates: DocTemplate[];
  /** Bumped by the page to reload after a change. */
  refreshKey: number;
  onOpen: (id: number) => void;
  emptyText: string;
};

const formatDate = (iso: string | null) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric" }) : "";

export default function DocList({
  kind,
  query = "",
  from = "",
  to = "",
  customer = "",
  fieldFilters,
  status,
  templates,
  refreshKey,
  onOpen,
  emptyText
}: DocListProps) {
  const [docs, setDocs] = useState<DocRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(
    async (offset: number) => {
      const params = new URLSearchParams({ offset: String(offset) });
      if (query.trim()) params.set("q", query.trim());
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      if (customer.trim()) params.set("customer", customer.trim());
      for (const [key, value] of Object.entries(fieldFilters ?? {})) {
        if (value.trim()) params.set(`f_${key}`, value.trim());
      }
      if (status) params.set("status", status);
      if (kind) params.set("kind", kind);
      return json<{ docs: DocRecord[]; total: number }>(await fetch(`/api/doc-scanner/docs?${params}`));
    },
    [kind, query, from, to, customer, fieldFilters, status]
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

  const summary = (doc: DocRecord) => {
    const template = templates.find((t) => t.id === doc.template_id);
    return (template?.fields ?? [])
      .filter((f) => f.kind !== "date" && doc.fields[f.key]?.value)
      .slice(0, 4)
      .map((f) => `${f.label}: ${doc.fields[f.key].value}`)
      .join(" · ");
  };

  return (
    <div>
      {error && (
        <p className="helper-text" role="alert" style={{ color: "#a51620" }}>
          {error}
        </p>
      )}

      <div className="ds-list">
        {docs.map((doc) => (
          <button key={doc.id} type="button" className="ds-item" onClick={() => onOpen(doc.id)}>
            <span className="ds-item-top">
              <span>
                {doc.template_name ?? "Not recognised"}
                {doc.doc_date ? ` · ${formatDate(doc.doc_date)}` : ""}
              </span>
              <span className={`ds-chip ${doc.status === "review" ? "ds-chip-review" : "ds-chip-ok"}`}>
                {doc.status === "review" ? "Check" : "Filed"}
              </span>
            </span>
            <span className="ds-item-meta">{summary(doc) || doc.file_name}</span>
          </button>
        ))}
      </div>

      {!loading && docs.length === 0 && !error && <p className="helper-text">{emptyText}</p>}
      {loading && <p className="helper-text">Loading…</p>}

      {docs.length < total && !loading && (
        <button type="button" className="button button-secondary button-block" onClick={more} style={{ marginTop: 12 }}>
          Show more ({total - docs.length} left)
        </button>
      )}
    </div>
  );
}
