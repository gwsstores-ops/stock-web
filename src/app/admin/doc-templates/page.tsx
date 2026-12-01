"use client";

import { useCallback, useEffect, useState } from "react";
import AppHeader from "@/components/AppHeader";
import TemplateEditor from "@/app/doc-scanner/TemplateEditor";
import { fetchTemplates } from "@/lib/docScanner/client";
import type { DocTemplate } from "@/lib/docScanner/types";

/** Doc Scanner templates, kept in Admin so only people with the password change them. */
export default function DocTemplatesPage() {
  const [templates, setTemplates] = useState<DocTemplate[]>([]);
  // undefined: no editor open, null: a new template.
  const [editing, setEditing] = useState<number | null | undefined>(undefined);
  const [error, setError] = useState("");

  const loadTemplates = useCallback(() => {
    fetchTemplates()
      .then(setTemplates)
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load templates"));
  }, []);

  useEffect(loadTemplates, [loadTemplates]);

  // The editor gets the whole screen so the sample page is big enough to draw on.
  return (
    <main className={`page-shell ${editing !== undefined ? "page-shell-full" : "page-shell-wide"}`}>
      <AppHeader title="Doc Templates" />

      {error && (
        <p className="helper-text" role="alert" style={{ color: "#a51620" }}>
          {error}
        </p>
      )}

      {editing !== undefined ? (
        <TemplateEditor id={editing} onClose={() => setEditing(undefined)} onSaved={loadTemplates} />
      ) : (
        <section className="panel">
          <div className="section-heading">
            <div>
              <p className="section-kicker">Doc Scanner</p>
              <h2>Document types</h2>
              <p>Each type lists the values to read - from boxes drawn on a sample, or by AI.</p>
            </div>
          </div>
          <div className="ds-list">
            {templates.map((t) => (
              <button key={t.id} type="button" className="ds-item" onClick={() => setEditing(t.id)}>
                <span className="ds-item-top">
                  <span>{t.name}</span>
                  {t.reader === "ai" && <span className="ds-chip">AI</span>}
                </span>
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
      )}
    </main>
  );
}
