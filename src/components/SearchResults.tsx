"use client";

import Image from "next/image";
import { useEffect, useState, type CSSProperties } from "react";
import { areaLabel } from "@/lib/areas";
import { drawSimpleList, type SimpleListItem } from "@/lib/simpleList";
import { isMixedPallet } from "@/lib/palletId";

export type SearchResultRow = {
  id: number;
  location: string | null;
  pallet_id: string | null;
  area: string;
  item: string;
  size: string;
  qty: number | null;
  gws_in_since: string | null;
  /** How many lines share this pallet ID at this location (2+ = mixed pallet). */
  pallet_lines?: number;
};

type SearchResultsProps = {
  rows: SearchResultRow[];
};

const RECENT_GWS_DAYS = 7;

// Items picked for the combined simple list survive new searches and page reloads on this device
const PICKED_KEY = "stock-web:simple-list-picked";

const areas = ["GWS-IN", "GWS", "W3", "W4"];

const isRecentGwsIn = (row: SearchResultRow) => {
  if (!row.gws_in_since) return false;
  const ageMs = Date.now() - new Date(row.gws_in_since).getTime();
  return ageMs <= RECENT_GWS_DAYS * 24 * 60 * 60 * 1000;
};

const areaIcon = (area: string) => {
  if (area === "GWS-IN") return "/gws-floor-recent.png";
  if (area === "GWS") return "/gws.png";
  if (area === "W3") return "/w3.png";
  if (area === "W4") return "/w4.png";
  return "";
};

const sectionTitle = (area: string) =>
  area === "GWS-IN" ? "RECENT MOVEMENT TO GWS (LAST 7 DAYS)" : areaLabel(area);

const locationIcon = (area: string) =>
  area === "GWS" || area === "GWS-IN" ? "/icons/BAY.png" : "/icons/stack.png";

const formatMovedAt = (value: string | null) => {
  if (!value) return "—";
  const date = new Date(value);
  const weekday = date.toLocaleDateString("en-GB", { weekday: "short" }).toUpperCase();
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = String(date.getFullYear()).slice(-2);
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return `${weekday}. ${day}/${month}/${year} ${time}`;
};

const getItemStyle = (item: string): CSSProperties => {
  if (item.toUpperCase().includes("HDG")) {
    return { color: "#777" };
  }
  return {};
};

// Black circle with a white chevron: the "show more" button next to a location or pallet ID
const ArrowButton = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button type="button" className="row-arrow-button" onClick={onClick} title={label} aria-label={label}>
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <circle cx="12" cy="12" r="12" fill="#000" />
      <path
        d="M10 7.5 14.5 12 10 16.5"
        fill="none"
        stroke="#fff"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  </button>
);

// Black ball with the number of lines on a mixed pallet. Pictures cover 1-20;
// more than that is drawn the same way.
const MixCountBall = ({ count, size = 22 }: { count: number; size?: number }) => {
  const label = `${count} items on this pallet`;
  return count >= 1 && count <= 20 ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/icons/mix-count/number-${count}.png`}
      width={size}
      height={size}
      alt={label}
      title={label}
      className="mix-count-ball"
    />
  ) : (
    <svg viewBox="0 0 24 24" width={size} height={size} role="img" aria-label={label} className="mix-count-ball">
      <title>{label}</title>
      <circle cx="12" cy="12" r="12" fill="#000" />
      <text x="12" y="16.2" textAnchor="middle" fontSize="11" fontWeight="700" fill="#fff" fontFamily="Arial, sans-serif">
        {count}
      </text>
    </svg>
  );
};

// A mixed pallet's button: one black pill with the line count on the left and
// the arrow on the right. The black ball blends into the pill, leaving the number.
const MixPillButton = ({ count, label, onClick }: { count: number; label: string; onClick: () => void }) => (
  <button type="button" className="mix-pill-button" onClick={onClick} title={label} aria-label={`${label} (${count} items)`}>
    <MixCountBall count={count} />
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <path
        d="M10 7.5 14.5 12 10 16.5"
        fill="none"
        stroke="#fff"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  </button>
);

// GWS floor locations ("FLOOR 1".."FLOOR 5") get a button that shows where the floors are
const isGwsFloor = (area: string, location: string | null) =>
  area === "GWS" && !!location && location.trim().toUpperCase().startsWith("FLOOR");

export default function SearchResults({ rows }: SearchResultsProps) {
  const [mixModalPalletId, setMixModalPalletId] = useState<string | null>(null);
  const [mixModalRows, setMixModalRows] = useState<SearchResultRow[]>([]);
  const [mixModalLoading, setMixModalLoading] = useState(false);
  const [floorMapLocation, setFloorMapLocation] = useState<string | null>(null);
  const [simpleList, setSimpleList] = useState<{
    url: string;
    blob: Blob;
    name: string;
    picked: boolean;
  } | null>(null);
  const [simpleListMessage, setSimpleListMessage] = useState("");
  const [picked, setPicked] = useState<SimpleListItem[]>([]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(PICKED_KEY);
      if (saved) setPicked(JSON.parse(saved));
    } catch {
      // storage blocked - list just starts empty
    }
  }, []);

  const savePicked = (next: SimpleListItem[]) => {
    setPicked(next);
    try {
      localStorage.setItem(PICKED_KEY, JSON.stringify(next));
    } catch {
      // storage blocked - list still works until the page is closed
    }
  };

  const openMixModal = async (palletId: string, location: string | null) => {
    setMixModalPalletId(palletId);
    setMixModalLoading(true);
    setMixModalRows([]);

    try {
      const res = await fetch(
        `/api/preview?field=pallet_id&match=exact&location=${encodeURIComponent(palletId)}`
      );
      const data = await res.json();
      // The same pallet ID at another location is a different pallet.
      setMixModalRows(((data.rows || []) as SearchResultRow[]).filter((r) => r.location === location));
    } finally {
      setMixModalLoading(false);
    }
  };

  const showSimpleList = (items: SimpleListItem[], name: string, isPicked: boolean) => {
    if (simpleList) URL.revokeObjectURL(simpleList.url);
    if (items.length === 0) {
      setSimpleList(null);
      return;
    }
    drawSimpleList(items).toBlob(blob => {
      if (!blob) return;
      setSimpleListMessage("");
      setSimpleList({
        url: URL.createObjectURL(blob),
        blob,
        name: `${name.replace(/[^A-Za-z0-9]+/g, "_")}.png`,
        picked: isPicked
      });
    }, "image/png");
  };

  // Only the warehouse rows are kept - that's all the simple list draws
  const currentItem = (): SimpleListItem => ({
    heading: `${filteredRows[0].item} ${filteredRows[0].size}`.trim(),
    rows: filteredRows
      .filter(r => r.area === "W3" || r.area === "W4")
      .map(({ area, location, pallet_id, qty, pallet_lines }) => ({ area, location, pallet_id, qty, pallet_lines }))
  });

  const openSimpleList = () => {
    const item = currentItem();
    showSimpleList([item], item.heading, false);
  };

  const openPickedList = () => showSimpleList(picked, "Stock_list", true);

  const closeSimpleList = () => {
    if (simpleList) URL.revokeObjectURL(simpleList.url);
    setSimpleList(null);
  };

  const addToList = () => {
    const item = currentItem();
    savePicked([...picked.filter(p => p.heading !== item.heading), item]);
  };

  const removeFromList = (heading: string) => {
    const next = picked.filter(p => p.heading !== heading);
    savePicked(next);
    showSimpleList(next, "Stock_list", true);
  };

  const clearList = () => {
    savePicked([]);
    closeSimpleList();
  };

  const copySimpleList = async () => {
    if (!simpleList) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": simpleList.blob })]);
      setSimpleListMessage("Copied - paste it into a message.");
    } catch {
      setSimpleListMessage("Copy not supported here - use Download or Share.");
    }
  };

  const shareSimpleList = async () => {
    if (!simpleList) return;
    const file = new File([simpleList.blob], simpleList.name, { type: "image/png" });
    try {
      await navigator.share({ files: [file] });
    } catch {
      // cancelled or unsupported
    }
  };

  const canShareFiles =
    typeof navigator !== "undefined" &&
    !!navigator.canShare &&
    navigator.canShare({ files: [new File([], "x.png", { type: "image/png" })] });

  const closeMixModal = () => {
    setMixModalPalletId(null);
    setMixModalRows([]);
  };

  const filteredRows = rows.filter(
    (row) => areas.includes(row.area) && (row.area !== "GWS-IN" || isRecentGwsIn(row))
  );

  const hasResults = filteredRows.length > 0;
  const hasWarehouseStock = filteredRows.some(r => r.area === "W3" || r.area === "W4");
  const currentHeading = hasResults
    ? `${filteredRows[0].item} ${filteredRows[0].size}`.trim()
    : "";
  const isPicked = picked.some(p => p.heading === currentHeading);

  if (!hasResults && picked.length === 0 && !simpleList) return null;

  const grouped = filteredRows.reduce<Record<string, SearchResultRow[]>>(
    (acc, row) => {
      if (!acc[row.area]) acc[row.area] = [];
      acc[row.area].push(row);
      return acc;
    },
    {}
  );

  return (
    <>
      {picked.length > 0 && (
        <section className="panel panel-flat picked-list-bar">
          <span>
            <strong>My list:</strong> {picked.length} item{picked.length === 1 ? "" : "s"}
          </span>
          <button type="button" className="button button-primary" onClick={openPickedList}>
            View list
          </button>
        </section>
      )}

      {hasResults && (
      <>
      <section className="panel panel-flat product-summary">
        <div>
          <p className="section-kicker">Current selection</p>
          <div
            className="product-name"
            style={getItemStyle(filteredRows[0].item)}
          >
            {filteredRows[0].item}
          </div>
        </div>
        <div className="product-summary-side">
          <span className="product-size">{filteredRows[0].size}</span>
          {hasWarehouseStock && (
            <>
              <button type="button" className="button button-primary" onClick={openSimpleList}>
                Simple list
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={addToList}
                disabled={isPicked}
              >
                {isPicked ? "In list ✓" : "Add to list"}
              </button>
            </>
          )}
        </div>
      </section>

      <div className="qty-unknown-note" role="note">
        QTY 1 = QTY UNKNOWN
      </div>

      <div className="gws-unlisted-note" role="note">
        <p>UNLISTED LOCATIONS MAY HAVE STOCK.</p>
        <p>SHELF, FLOOR, RACK BAYS NOT UPDATED, ETC.</p>
        <p>CHECK WITH TOM AND INTACT IF THIS IS LIKELY.</p>
      </div>

      <div aria-live="polite">
        {areas
          .filter((area) => grouped[area])
          .map((area) => (
            <section key={area} className="panel area-section">
              <div
                className={`area-header area-header-${area.toLowerCase()}`}
              >
                <Image
                  src={areaIcon(area)}
                  className="area-icon"
                  alt={sectionTitle(area)}
                  width={42}
                  height={42}
                />
                <div className="area-title">{sectionTitle(area)}</div>
                <div className="area-count">
                  {grouped[area].length} {area === "GWS-IN" ? "pallet" : "location"}
                  {grouped[area].length === 1 ? "" : "s"}
                </div>
              </div>

              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      {area === "GWS-IN" ? (
                        <th>Pallet ID</th>
                      ) : (
                        <th>
                          <span className="location-header">
                            <Image
                              src={locationIcon(area)}
                              className="location-icon"
                              alt="Location"
                              width={96}
                              height={96}
                            />
                          </span>
                        </th>
                      )}
                      {area !== "GWS-IN" && <th>Pallet ID</th>}
                      <th>Qty</th>
                      {area === "GWS-IN" && <th>Moved</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {grouped[area]
                      .sort((a, b) =>
                        (a.location ?? a.pallet_id ?? "").localeCompare(
                          b.location ?? b.pallet_id ?? ""
                        )
                      )
                      .map((row) => (
                        <tr key={row.id}>
                          {area !== "GWS-IN" && (
                            <td>
                              {row.location ?? "—"}
                              {isGwsFloor(area, row.location) && (
                                <ArrowButton
                                  label={`Show where ${row.location} is`}
                                  onClick={() => setFloorMapLocation(row.location)}
                                />
                              )}
                            </td>
                          )}
                          <td>
                            {row.pallet_id ?? "—"}
                            {row.pallet_id && isMixedPallet(row.pallet_lines) && (
                              <MixPillButton
                                count={row.pallet_lines!}
                                label={`Show what is on ${row.pallet_id}`}
                                onClick={() => openMixModal(row.pallet_id!, row.location)}
                              />
                            )}
                          </td>
                          <td>{(row.qty ?? 0).toLocaleString()}</td>
                          {area === "GWS-IN" && <td>{formatMovedAt(row.gws_in_since)}</td>}
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
      </div>
      </>
      )}

      {floorMapLocation && (
        <div className="modal-overlay" onClick={() => setFloorMapLocation(null)}>
          <div
            className="modal-panel"
            style={{ width: "min(100%, 760px)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <p className="section-kicker">GWS floor map</p>
                <h2>{floorMapLocation}</h2>
              </div>
              <button
                type="button"
                className="modal-close"
                onClick={() => setFloorMapLocation(null)}
              >
                Close
              </button>
            </div>

            <Image
              src="/gws-floor-map.png"
              alt="GWS floor map: floors 1 to 5, the big door and the small door"
              width={1536}
              height={1024}
              style={{ width: "100%", height: "auto" }}
            />
          </div>
        </div>
      )}

      {simpleList && (
        <div className="modal-overlay" onClick={closeSimpleList}>
          <div
            className="modal-panel"
            style={{ width: "min(100%, 520px)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <p className="section-kicker">{simpleList.picked ? "My list" : "Simple list"}</p>
                <h2>Warehouses only</h2>
              </div>
              <button type="button" className="modal-close" onClick={closeSimpleList}>
                Close
              </button>
            </div>

            {/* eslint-disable-next-line @next/next/no-img-element -- blob URL */}
            <img
              src={simpleList.url}
              alt="Simple list"
              style={{ width: "100%", height: "auto", border: "1px solid #ddd" }}
            />

            <div className="button-row" style={{ marginTop: 14 }}>
              {canShareFiles && (
                <button type="button" className="button button-primary" onClick={shareSimpleList}>
                  Share
                </button>
              )}
              <button type="button" className="button button-secondary" onClick={copySimpleList}>
                Copy
              </button>
              <a
                className="button button-secondary"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  textDecoration: "none",
                  textTransform: "none",
                  letterSpacing: "normal"
                }}
                href={simpleList.url}
                download={simpleList.name}
              >
                Download
              </a>
            </div>
            {simpleListMessage && <p style={{ marginTop: 10 }}>{simpleListMessage}</p>}

            {simpleList.picked && (
              <div className="picked-list-items">
                {picked.map(p => (
                  <div key={p.heading} className="picked-list-item">
                    <span>{p.heading}</span>
                    <button
                      type="button"
                      className="button button-secondary"
                      onClick={() => removeFromList(p.heading)}
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <button type="button" className="button button-danger" onClick={clearList}>
                  Clear list
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {mixModalPalletId && (
        <div className="modal-overlay" onClick={closeMixModal}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <p className="section-kicker">Mixed pallet</p>
                <h2 style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  {mixModalPalletId}
                  {!mixModalLoading && mixModalRows.length > 0 && <MixCountBall count={mixModalRows.length} size={30} />}
                </h2>
              </div>
              <button
                type="button"
                className="modal-close"
                onClick={closeMixModal}
              >
                Close
              </button>
            </div>

            {mixModalLoading ? (
              <div className="empty-state">Loading…</div>
            ) : mixModalRows.length === 0 ? (
              <div className="empty-state">No items found for this pallet.</div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Size</th>
                      <th>Qty</th>
                    </tr>
                  </thead>
                  <tbody>
                    {mixModalRows.map((row) => (
                      <tr key={row.id}>
                        <td style={getItemStyle(row.item)}>{row.item}</td>
                        <td>{row.size}</td>
                        <td>{(row.qty ?? 0).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
