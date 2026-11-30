"use client";

import { useCallback, useEffect, useState } from "react";
import AppHeader from "@/components/AppHeader";
import AddTab from "./AddTab";
import DocList from "./DocList";
import DocViewer from "./DocViewer";
import TemplateEditor from "./TemplateEditor";
import { fetchTemplates, json } from "@/lib/docScanner/client";
import type { DocTemplate } from "@/lib/docScanner/types";

type Tab = "search" | "add" | "review" | "templates";

// Supabase's free plan storage.
const STORAGE_LIMIT_BYTES = 1024 ** 3;

const TABS: { id: Tab; label: string }[] = [
  { id: "search", label: "Search" },
  { id: "add", label: "Add" },
  { id: "review", label: "Review" },
  { id: "templates", label: "Templates" }
];

export default function DocScannerPage() {
  const [tab, setTab] = useState<Tab>("search");
  const [templates, setTemplates] = useState<DocTemplate[]>([]);
  const [query, setQuery] = useState("");
  const [openDoc, setOpenDoc] = useState<number | null>(null);
  // undefined: no editor open, null: a new template.
  const [editing, setEditing] = useState<number | null | undefined>(undefined);
  const [refreshKey, setRefreshKey] = useState(0);
  const [reviewCount, setReviewCount] = useState(0);
  const [usedBytes, setUsedBytes] = useState<number | null>(null);
  const [error, setError] = useState("");

  const loadTemplates = useCallback(() => {
    fetchTemplates()
      .then(setTemplates)
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load templates"));
  }, []);

  useEffect(loadTemplates, [loadTemplates]);

  useEffect(() => {
    fetch("/api/doc-scanner/docs?status=review")
      .then((res) => json<{ total: number }>(res))
      .then((data) => setReviewCount(data.total))
      .catch(() => {
        // Only the badge is missing.
      });
    fetch("/api/doc-scanner/usage")
      .then((res) => json<{ bytes: number }>(res))
      .then((data) => setUsedBytes(data.bytes))
      .catch(() => {
        // Only the storage line is missing.
      });
  }, [refreshKey]);

  const changed = () => setRefreshKey((k) => k + 1);

  const switchTab = (next: Tab) => {
    setTab(next);
    setOpenDoc(null);
    setEditing(undefined);
  };

  // The template editor gets the whole screen so the sample page is big enough to draw on.
  const shellWidth = tab === "templates" && editing !== undefined ? "page-shell-full" : "page-shell-wide";

  return (
    <main className={`page-shell ${shellWidth}`}>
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
        <DocViewer id={openDoc} templates={templates} onClose={() => setOpenDoc(null)} onChanged={changed} />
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
            <div style={{ marginTop: 14 }}>
              <DocList
                query={query}
                templates={templates}
                refreshKey={refreshKey}
                onOpen={setOpenDoc}
                emptyText={query ? "Nothing found." : "No documents yet - add some on the Add tab."}
              />
            </div>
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

        {tab === "templates" &&
          (editing !== undefined ? (
            <TemplateEditor id={editing} onClose={() => setEditing(undefined)} onSaved={loadTemplates} />
          ) : (
            <section className="panel">
              <div className="section-heading">
                <div>
                  <p className="section-kicker">Templates</p>
                  <h2>Document types</h2>
                  <p>Each type lists the values to read - from boxes drawn on a sample, or by AI.</p>
                </div>
              </div>
              <div className="ds-list">
                {templates.map((t) => (
                  <button key={t.id} type="button" className="ds-item" onClick={() => setEditing(t.id)}>
                    <span className="ds-item-top">{t.name}</span>
                    <span className="ds-item-meta">{t.fields.map((f) => f.label).join(" · ")}</span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="button button-primary button-block"
                style={{ marginTop: 14 }}
                onClick={() => setEditing(null)}
              >
                + New template
              </button>
            </section>
          ))}
      </div>
    </main>
  );
}
