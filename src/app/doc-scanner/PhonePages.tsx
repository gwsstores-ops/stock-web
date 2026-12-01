"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { photosToPdf } from "@/lib/docScanner/read";
import { WHOLE_PHOTO, findPage, loadPhoto, scanPage, type Corners, type Rotation } from "@/lib/docScanner/pageScan";

type Page = {
  key: number;
  photo: File;
  /** The photo small enough to show while moving the corners. */
  preview: string;
  corners: Corners;
  rotation: Rotation;
  result: Blob;
  url: string;
};

type PhonePagesProps = {
  /** Hands over the finished pages as one PDF to file. */
  onFile: (pdf: File) => void;
};

const PREVIEW_SIDE = 1000;

const shrink = (canvas: HTMLCanvasElement, maxSide: number) => {
  const ratio = Math.min(1, maxSide / Math.max(canvas.width, canvas.height));
  const small = document.createElement("canvas");
  small.width = Math.round(canvas.width * ratio);
  small.height = Math.round(canvas.height * ratio);
  small.getContext("2d")?.drawImage(canvas, 0, 0, small.width, small.height);
  return small;
};

/**
 * Photograph a document page by page, like a scanner app: each page is found,
 * cropped and squared up, and its paper whitened. Tap a page to move its
 * corners, turn it, reorder or delete it, then file them all as one document.
 */
export default function PhonePages({ onFile }: PhonePagesProps) {
  const [pages, setPages] = useState<Page[]>([]);
  const [clean, setClean] = useState(true);
  const [editing, setEditing] = useState<number | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const cameraInput = useRef<HTMLInputElement>(null);
  const nextKey = useRef(0);
  const urls = useRef(new Set<string>());

  // Let go of the page images when leaving the screen.
  useEffect(() => {
    const held = urls.current;
    return () => held.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const finish = async (
    page: Omit<Page, "result" | "url">,
    cleanUp = clean,
    loaded?: HTMLCanvasElement
  ): Promise<Page> => {
    const photo = loaded ?? (await loadPhoto(page.photo));
    const result = await scanPage(photo, { corners: page.corners, rotation: page.rotation, clean: cleanUp });
    const url = URL.createObjectURL(result);
    urls.current.add(url);
    return { ...page, result, url };
  };

  const release = (page: Page) => {
    URL.revokeObjectURL(page.url);
    urls.current.delete(page.url);
  };

  const addPhotos = async (files: File[]) => {
    setError("");
    for (const file of files) {
      setBusy("Straightening the page…");
      try {
        const photo = await loadPhoto(file);
        const page = await finish(
          {
            key: nextKey.current++,
            photo: file,
            preview: shrink(photo, PREVIEW_SIDE).toDataURL("image/jpeg", 0.8),
            corners: findPage(photo),
            rotation: 0
          },
          clean,
          photo
        );
        setPages((current) => [...current, page]);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not use that photo");
      }
    }
    setBusy("");
  };

  const replace = async (key: number, change: Partial<Pick<Page, "corners" | "rotation">>) => {
    const page = pages.find((p) => p.key === key);
    if (!page) return;
    setBusy("Straightening the page…");
    try {
      const updated = await finish({ ...page, ...change });
      release(page);
      setPages((current) => current.map((p) => (p.key === key ? updated : p)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not redo the page");
    } finally {
      setBusy("");
    }
  };

  const setCleanUp = async (on: boolean) => {
    setClean(on);
    setBusy(on ? "Cleaning up the pages…" : "Putting the colour back…");
    try {
      const redone: Page[] = [];
      for (const page of pages) redone.push(await finish(page, on));
      pages.forEach(release);
      setPages(redone);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not redo the pages");
    } finally {
      setBusy("");
    }
  };

  const remove = (key: number) => {
    const page = pages.find((p) => p.key === key);
    if (page) release(page);
    setPages((current) => current.filter((p) => p.key !== key));
    setEditing(null);
  };

  const move = (key: number, by: -1 | 1) =>
    setPages((current) => {
      const from = current.findIndex((p) => p.key === key);
      const to = from + by;
      if (from < 0 || to < 0 || to >= current.length) return current;
      const reordered = [...current];
      [reordered[from], reordered[to]] = [reordered[to], reordered[from]];
      return reordered;
    });

  const startAgain = () => {
    pages.forEach(release);
    setPages([]);
    setEditing(null);
  };

  const fileAll = async () => {
    setBusy("Making the PDF…");
    try {
      const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
      const pdf = await photosToPdf(
        pages.map((p, i) => new File([p.result], `page-${i + 1}.jpg`, { type: "image/jpeg" })),
        `Photo ${stamp}.pdf`
      );
      startAgain();
      onFile(pdf);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not make the PDF");
    } finally {
      setBusy("");
    }
  };

  const editingPage = pages.find((p) => p.key === editing);

  return (
    <section className="panel">
      <div className="section-heading">
        <div>
          <p className="section-kicker">Phone</p>
          <h2>Photograph a document</h2>
          <p>
            Lay it flat on a darker surface in good light. Each page is cropped and straightened - tap one to fix its
            corners. Take the pages in order, then file them together.
          </p>
        </div>
      </div>

      {error && (
        <p className="helper-text" role="alert" style={{ color: "#a51620" }}>
          {error}
        </p>
      )}

      {editingPage ? (
        <CornerEditor
          key={editingPage.key}
          page={editingPage}
          index={pages.indexOf(editingPage)}
          count={pages.length}
          busy={Boolean(busy)}
          onApply={(change) => replace(editingPage.key, change)}
          onMove={(by) => move(editingPage.key, by)}
          onDelete={() => remove(editingPage.key)}
          onClose={() => setEditing(null)}
        />
      ) : (
        <>
          {pages.length > 0 && (
            <div className="ds-thumbs">
              {pages.map((page, i) => (
                <button key={page.key} type="button" className="ds-thumb" onClick={() => setEditing(page.key)}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- a local page image */}
                  <img src={page.url} alt={`Page ${i + 1}`} />
                  <span className="ds-thumb-number">{i + 1}</span>
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            className="button button-secondary button-block"
            onClick={() => cameraInput.current?.click()}
            disabled={Boolean(busy)}
          >
            {pages.length ? `Take page ${pages.length + 1}` : "Take a photo"}
          </button>

          {pages.length > 0 && (
            <>
              <label className="ds-inline helper-text" style={{ margin: "10px 0 0" }}>
                <input type="checkbox" checked={clean} onChange={(e) => setCleanUp(e.target.checked)} disabled={Boolean(busy)} />
                Clean up (white paper, black print)
              </label>
              <div className="ds-inline" style={{ marginTop: 10 }}>
                <button type="button" className="button button-primary" style={{ flex: 1 }} onClick={fileAll} disabled={Boolean(busy)}>
                  File {pages.length} page{pages.length === 1 ? "" : "s"} as one document
                </button>
                <button type="button" className="button button-secondary" onClick={startAgain} disabled={Boolean(busy)}>
                  Start again
                </button>
              </div>
            </>
          )}
        </>
      )}

      {busy && <p className="helper-text">{busy}</p>}

      <input
        ref={cameraInput}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          addPhotos([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
    </section>
  );
}

type CornerEditorProps = {
  page: Page;
  index: number;
  count: number;
  busy: boolean;
  onApply: (change: { corners: Corners; rotation: Rotation }) => void;
  onMove: (by: -1 | 1) => void;
  onDelete: () => void;
  onClose: () => void;
};

const CORNER_NAMES = ["top left", "top right", "bottom right", "bottom left"];

/** The whole photo with the page's four corners to drag into place. */
function CornerEditor({ page, index, count, busy, onApply, onMove, onDelete, onClose }: CornerEditorProps) {
  const [corners, setCorners] = useState<Corners>(page.corners);
  const [rotation, setRotation] = useState<Rotation>(page.rotation);
  const [dragging, setDragging] = useState<number | null>(null);
  const frame = useRef<HTMLDivElement>(null);

  const changed = rotation !== page.rotation || corners.some((c, i) => c.x !== page.corners[i].x || c.y !== page.corners[i].y);

  const drag = (e: PointerEvent) => {
    if (dragging === null || !frame.current) return;
    const rect = frame.current.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    setCorners((current) => current.map((c, i) => (i === dragging ? { x, y } : c)) as Corners);
  };

  return (
    <div className="form-stack">
      <p className="helper-text" style={{ margin: 0 }}>
        Page {index + 1} of {count}. Drag the dots onto the corners of the page.
        {rotation ? ` Turned ${rotation}°.` : ""}
      </p>

      <div ref={frame} className="ds-page ds-corners" onPointerMove={drag} onPointerUp={() => setDragging(null)}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a local photo */}
        <img src={page.preview} alt={`Photo of page ${index + 1}`} />
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <polygon points={corners.map((c) => `${c.x * 100},${c.y * 100}`).join(" ")} />
        </svg>
        {corners.map((c, i) => (
          <span
            key={i}
            className="ds-corner"
            aria-hidden="true"
            title={`Page ${CORNER_NAMES[i]} corner`}
            data-active={dragging === i}
            style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%` }}
            onPointerDown={(e) => {
              e.currentTarget.parentElement?.setPointerCapture(e.pointerId);
              setDragging(i);
            }}
          />
        ))}
      </div>

      <div className="ds-inline">
        <button type="button" className="button button-secondary" onClick={() => setRotation(((rotation + 90) % 360) as Rotation)}>
          Turn ↻
        </button>
        <button type="button" className="button button-secondary" onClick={() => setCorners(WHOLE_PHOTO)}>
          Whole photo
        </button>
        <button type="button" className="button button-secondary" onClick={() => onMove(-1)} disabled={index === 0}>
          ← Earlier
        </button>
        <button type="button" className="button button-secondary" onClick={() => onMove(1)} disabled={index === count - 1}>
          Later →
        </button>
      </div>

      <div className="ds-inline">
        <button
          type="button"
          className="button button-primary"
          style={{ flex: 1 }}
          disabled={busy}
          onClick={() => {
            if (changed) onApply({ corners, rotation });
            onClose();
          }}
        >
          Done
        </button>
        <button type="button" className="button button-danger" onClick={onDelete} disabled={busy}>
          Delete page
        </button>
      </div>
    </div>
  );
}
