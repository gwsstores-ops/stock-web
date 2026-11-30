"use client";

import { useRef, useState, type DragEvent } from "react";
import { fileDocument, type FileStage } from "@/lib/docScanner/client";
import { photosToPdf } from "@/lib/docScanner/read";
import type { DocTemplate } from "@/lib/docScanner/types";

type AddTabProps = {
  templates: DocTemplate[];
  onFiled: () => void;
  onOpen: (id: number) => void;
};

type Job = {
  name: string;
  state: "waiting" | "working" | "indexed" | "review" | "duplicate" | "error";
  note: string;
  id?: number;
};

const stageText = (stage: FileStage) => {
  if (stage === "preparing") return "Preparing…";
  if (stage === "reading") return "Opening…";
  if (stage === "uploading") return "Saving…";
  const of = stage.pages > 1 ? ` page ${stage.page} of ${stage.pages}` : "";
  return stage.stage === "ocr" ? `Reading${of}…` : `Checking${of}…`;
};

/** Upload PDFs or photos, or take photos of a document page by page on a phone. */
export default function AddTab({ templates, onFiled, onOpen }: AddTabProps) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [photos, setPhotos] = useState<File[]>([]);
  const [over, setOver] = useState(false);
  const running = useRef(false);
  const jobCount = useRef(0);
  const queue = useRef<{ file: File; source: "upload" | "phone"; index: number }[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);

  const update = (index: number, change: Partial<Job>) =>
    setJobs((current) => current.map((job, i) => (i === index ? { ...job, ...change } : job)));

  // One at a time: OCR is heavy, and the phone has to stay responsive.
  const run = async () => {
    if (running.current) return;
    running.current = true;

    while (queue.current.length) {
      const { file, source, index } = queue.current.shift()!;
      update(index, { state: "working", note: "Starting…" });
      try {
        const outcome = await fileDocument(file, source, templates, (stage) =>
          update(index, { note: stageText(stage) })
        );
        if (outcome.kind === "duplicate") {
          update(index, { state: "duplicate", note: "Already filed", id: outcome.id });
        } else {
          update(index, {
            state: outcome.status,
            id: outcome.id,
            note:
              outcome.status === "indexed"
                ? `Filed as ${outcome.templateName}`
                : outcome.templateName
                  ? `${outcome.templateName} – some fields need checking`
                  : "Not recognised – sent to Review"
          });
        }
        onFiled();
      } catch (err) {
        update(index, { state: "error", note: err instanceof Error ? err.message : "Failed" });
      }
    }

    running.current = false;
  };

  const add = (files: File[], source: "upload" | "phone") => {
    if (!files.length) return;
    files.forEach((file, i) => queue.current.push({ file, source, index: jobCount.current + i }));
    jobCount.current += files.length;
    setJobs((current) => [
      ...current,
      ...files.map((file) => ({ name: file.name, state: "waiting" as const, note: "Waiting…" }))
    ]);
    // After the jobs are in state, so update() can find them.
    setTimeout(run, 0);
  };

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    add([...e.dataTransfer.files], "upload");
  };

  const filePhotos = async () => {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
    const pdf = await photosToPdf(photos, `Photo ${stamp}.pdf`);
    setPhotos([]);
    add([pdf], "phone");
  };

  const chip = (state: Job["state"]) =>
    state === "indexed" ? "ds-chip-ok" : state === "error" ? "ds-chip-error" : "ds-chip-review";

  return (
    <>
      <section className="panel">
        <div className="section-heading">
          <div>
            <p className="section-kicker">Add documents</p>
            <h2>Upload scans</h2>
            <p>PDFs or photos. Each file is one document; they&apos;re read and filed one after another.</p>
          </div>
        </div>

        <div
          className="ds-drop"
          data-over={over}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={handleDrop}
        >
          <span className="helper-text" style={{ margin: 0 }}>Drop files here, or</span>
          <button type="button" className="button button-primary" onClick={() => fileInput.current?.click()}>
            Choose files
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="application/pdf,image/*"
            multiple
            hidden
            onChange={(e) => {
              add([...(e.target.files ?? [])], "upload");
              e.target.value = "";
            }}
          />
        </div>
      </section>

      <section className="panel">
        <div className="section-heading">
          <div>
            <p className="section-kicker">Phone</p>
            <h2>Photograph a document</h2>
            <p>Lay it flat in good light and fill the frame. Take each page in order, then file them together.</p>
          </div>
        </div>

        <button type="button" className="button button-secondary button-block" onClick={() => cameraInput.current?.click()}>
          {photos.length ? `Take page ${photos.length + 1}` : "Take a photo"}
        </button>
        <input
          ref={cameraInput}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={(e) => {
            const picked = [...(e.target.files ?? [])];
            setPhotos((current) => [...current, ...picked]);
            e.target.value = "";
          }}
        />

        {photos.length > 0 && (
          <div className="ds-inline" style={{ marginTop: 10 }}>
            <button type="button" className="button button-primary" style={{ flex: 1 }} onClick={filePhotos}>
              File {photos.length} page{photos.length === 1 ? "" : "s"} as one document
            </button>
            <button type="button" className="button button-secondary" onClick={() => setPhotos([])}>
              Start again
            </button>
          </div>
        )}
      </section>

      {jobs.length > 0 && (
        <section className="panel">
          <div className="ds-list">
            {jobs.map((job, i) => (
              <button
                key={i}
                type="button"
                className="ds-item"
                disabled={!job.id}
                onClick={() => job.id && onOpen(job.id)}
              >
                <span className="ds-item-top">
                  <span style={{ overflowWrap: "anywhere" }}>{job.name}</span>
                  {job.state !== "waiting" && job.state !== "working" && (
                    <span className={`ds-chip ${chip(job.state)}`}>
                      {job.state === "indexed" ? "Filed" : job.state === "error" ? "Failed" : job.state === "duplicate" ? "Duplicate" : "Check"}
                    </span>
                  )}
                </span>
                <span className="ds-item-meta">{job.note}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
