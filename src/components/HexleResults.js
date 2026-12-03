// src/components/HexleResults.js
"use client";

import React, { useEffect, useRef, useState } from "react";
import { FiArchive, FiChevronRight, FiShare2 } from "react-icons/fi";
import HexIcon from "./HexIcon";
import Modal from "./Modal";
import {
  HEXLE_FULL_COLOR,
  HEXLE_FULL_HOVER,
  difficultyColor,
} from "../app/difficultyStyles";
import {
  buildShareText,
  formatCountdown,
  formatHexleDate,
  formatTime,
  getHexleNumber,
  getTodayKey,
  msUntilLocalMidnight,
  totalTime,
} from "../app/hexle/daily";

/** Copy text to the clipboard, with a fallback for non-secure contexts. */
async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(textarea);
  if (!ok) throw new Error("copy failed");
}

/**
 * Wordle-style end-of-gauntlet popup: total time, stats, per-puzzle times,
 * next-Hexle countdown and a share button. `puzzles`/`times` are the version's puzzles
 * (all 5, or the Beginner's first 3); `onContinue` adds a "Finish full Hexle" button and
 * `onArchive` opens the archive. For a past day (`archive`), the date is shown and the
 * countdown is swapped for a way back to today's Hexle (`onToday`).
 */
export default function HexleResults({
  dateKey,
  name,
  path,
  puzzles,
  times,
  stats,
  onClose,
  onReview,
  onHome,
  homeLabel = "More puzzles",
  onContinue,
  onArchive,
  archive = false,
  onToday,
}) {
  const [remaining, setRemaining] = useState(() => msUntilLocalMidnight());
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  useEffect(() => {
    if (archive) return; // no countdown on a past day
    const id = setInterval(() => setRemaining(msUntilLocalMidnight()), 1000);
    return () => clearInterval(id);
  }, [archive]);
  useEffect(() => () => clearTimeout(toastTimerRef.current), []);

  const showToast = (message) => {
    setToast(message);
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2000);
  };

  const handleShare = async () => {
    const text = buildShareText(dateKey, times, `${window.location.origin}${path}`, name);
    const isTouch = window.matchMedia?.("(pointer: coarse)").matches;
    if (isTouch && typeof navigator.share === "function") {
      try {
        await navigator.share({ text });
        return;
      } catch (err) {
        if (err?.name === "AbortError") return; // user closed the share sheet
        // otherwise fall back to copying
      }
    }
    try {
      await copyText(text);
      showToast("Copied results to clipboard");
    } catch {
      showToast("Couldn't copy results");
    }
  };

  const total = totalTime(times);
  const slowest = Math.max(...times, 1);
  const hasHistoryAvg = stats.prevAvgPerPuzzle.some((a) => a !== null);

  const statTiles = [
    { label: "Played", value: stats.played },
    { label: "Current Streak", value: stats.currentStreak },
    { label: "Max Streak", value: stats.maxStreak },
    { label: "Best Time", value: stats.bestTotal == null ? "-" : formatTime(stats.bestTotal) },
    { label: "Avg Time", value: stats.avgTotal == null ? "-" : formatTime(stats.avgTotal) },
  ];

  return (
    <>
      <Modal onClose={onClose} className="hexleBox" closeLabel="Close results">
        <div className="hexleScroll">
          <h2 className="hexleTitle">
            {name} #{getHexleNumber(dateKey)}
          </h2>
          {archive && <div className="hexleDate">{formatHexleDate(dateKey)}</div>}
          <div className="hexleTotal">{formatTime(total)}</div>
          {stats.isPersonalBest && <div className="hexleBest">★ Personal best!</div>}

          <h3 className="hexleSection">Statistics</h3>
          <div className="hexleStats">
            {statTiles.map(({ label, value }) => (
              <div className="hexleStat" key={label}>
                <div className="hexleStatValue">{value}</div>
                <div className="hexleStatLabel">{label}</div>
              </div>
            ))}
          </div>

          <h3 className="hexleSection">{archive ? "Times" : "Today's Times"}</h3>
          <div className="hexleRows">
            {puzzles.map((puzzle, i) => {
              const color = difficultyColor(puzzle.difficulty);
              const avg = stats.prevAvgPerPuzzle[i];
              const diff = avg == null ? null : times[i] - avg;
              const showDiff = diff !== null && Math.abs(diff) >= 1000;
              return (
                <button
                  key={puzzle.id}
                  className="hexleRow"
                  onClick={() => onReview(i)}
                  aria-label={`Review puzzle ${i + 1}`}
                >
                  <HexIcon text={i + 1} color={color} size={28} fontSize="48" />
                  <span className="hexleBarTrack">
                    <span
                      className="hexleBar"
                      style={{
                        width: `${Math.max(8, (times[i] / slowest) * 100)}%`,
                        backgroundColor: color,
                      }}
                    />
                  </span>
                  <span className="hexleRowTime">{formatTime(times[i])}</span>
                  {hasHistoryAvg && (
                    <span
                      className="hexleRowDiff"
                      style={{ color: diff < 0 ? "#228B22" : "#c0392b" }}
                      title="Compared with your average"
                    >
                      {showDiff ? `${diff < 0 ? "-" : "+"}${formatTime(Math.abs(diff))}` : ""}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {hasHistoryAvg && <div className="hexleHint">+/- vs. your average</div>}

          <div className="hexleFooter">
            {archive ? (
              // A past day has no countdown: in its place, a way to today's Hexle.
              <button className="hexleNext hexleToday" onClick={onToday}>
                <div className="hexleNextLabel">Today&apos;s Hexle</div>
                <div className="hexleNextTime">
                  Play #{getHexleNumber(getTodayKey())}
                  <FiChevronRight style={{ verticalAlign: "middle", marginLeft: 2 }} />
                </div>
              </button>
            ) : (
              <div className="hexleNext">
                <div className="hexleNextLabel">Next Hexle</div>
                <div className="hexleNextTime">
                  {remaining > 0 ? formatCountdown(remaining) : "Ready!"}
                </div>
              </div>
            )}
            <div className="hexleDivider" />
            <button className="overlayButton hexleShare" onClick={handleShare}>
              Share <FiShare2 style={{ verticalAlign: "middle", marginLeft: 6 }} />
            </button>
          </div>

          {/* Next to "Finish full Hexle" the archive is a secondary link; otherwise a button. */}
          <div className="overlayActions hexleActions">
            <div className="overlayButtons">
              <button className="overlayButton" onClick={onHome}>
                {homeLabel}
              </button>
              {onContinue ? (
                <button className="overlayButton hexleFull" onClick={onContinue}>
                  Finish full Hexle
                </button>
              ) : (
                <button className="overlayButton archiveButton" onClick={onArchive}>
                  <FiArchive style={{ verticalAlign: "middle", marginRight: 8 }} />
                  Archive
                </button>
              )}
            </div>
            <div className="hexleLinks">
              <button className="overlayLink" onClick={() => onReview(null)}>
                Review
              </button>
              {onContinue && (
                <button className="overlayLink" onClick={onArchive}>
                  Hexle Archive
                </button>
              )}
            </div>
          </div>
        </div>
      </Modal>

      {toast && <div className="hexleToast">{toast}</div>}

      <style jsx>{`
        :global(.overlayBox.hexleBox) {
          box-sizing: border-box;
          /* leave room for the close button that sits 14px outside the card */
          width: min(440px, calc(100vw - 40px));
          padding: 16px 14px;
        }
        .hexleScroll {
          max-height: calc(90svh - 40px);
          overflow-y: auto;
          touch-action: pan-y;
          padding: 0 6px;
        }
        .hexleTitle {
          margin: 0;
          font-family: sans-serif;
          color: #06404b;
          font-size: 22px;
        }
        .hexleDate {
          margin-top: 4px;
          font-family: sans-serif;
          font-size: 14px;
          color: #555;
        }
        .hexleTotal {
          font-family: sans-serif;
          font-size: 40px;
          font-weight: bold;
          margin-top: 10px;
          color: #333;
        }
        .hexleBest {
          display: inline-block;
          margin-top: 8px;
          padding: 4px 10px;
          border-radius: 10px;
          background: #ffe173;
          color: #6b4f00;
          font-family: sans-serif;
          font-size: 12px;
          font-weight: bold;
        }
        .hexleSection {
          margin: 18px 0 8px;
          font-family: sans-serif;
          font-size: 13px;
          letter-spacing: 1px;
          text-transform: uppercase;
          color: #06404b;
        }
        .hexleStats {
          display: flex;
          flex-wrap: wrap;
          justify-content: center;
          gap: 8px 4px;
        }
        .hexleStat {
          flex: 0 0 30%;
          min-width: 0;
        }
        .hexleStatValue {
          font-family: sans-serif;
          font-size: 24px;
          font-weight: bold;
          color: #333;
        }
        .hexleStatLabel {
          /* same default serif font as the puzzle info ("Regions Made", "Color to Win") */
          font-family: serif;
          font-size: 13px;
          color: #000;
          margin-top: 0;
        }
        .hexleRows {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .hexleRow {
          display: flex;
          align-items: center;
          gap: 8px;
          width: 100%;
          padding: 2px 4px;
          border: none;
          background: none;
          border-radius: 8px;
          cursor: pointer;
          font: inherit;
        }
        .hexleRow:hover {
          background: #eef6f8;
        }
        .hexleBarTrack {
          flex: 1;
          height: 18px;
          border-radius: 5px;
          background: #eef3f5;
          overflow: hidden;
          display: flex;
        }
        .hexleBar {
          display: block;
          height: 100%;
          border-radius: 5px;
          transition: width 0.6s ease;
        }
        .hexleRowTime {
          font-family: sans-serif;
          font-size: 14px;
          font-weight: bold;
          color: #333;
          min-width: 44px;
          text-align: right;
        }
        .hexleRowDiff {
          font-family: sans-serif;
          font-size: 11px;
          min-width: 40px;
          margin-left: 3px;
          text-align: left;
        }
        .hexleHint {
          margin-top: 4px;
          font-family: sans-serif;
          font-size: 10px;
          color: #777;
          text-align: right;
        }
        .hexleFooter {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 16px;
          margin-top: 18px;
        }
        .hexleNext {
          flex: 1;
          text-align: center;
        }
        .hexleNextLabel {
          font-family: sans-serif;
          font-size: 12px;
          text-transform: uppercase;
          color: #06404b;
        }
        .hexleNextTime {
          font-family: sans-serif;
          font-size: 22px;
          font-weight: bold;
          color: #333;
          margin-top: 4px;
        }
        .hexleDivider {
          width: 2px;
          align-self: stretch;
          background: #ddd;
        }
        .hexleShare {
          flex: 1;
          white-space: nowrap;
          background-color: #5a9cf2;
        }
        .hexleShare:hover {
          background-color: #4688e0;
        }
        .hexleFull {
          background-color: ${HEXLE_FULL_COLOR};
        }
        .hexleFull:hover {
          background-color: ${HEXLE_FULL_HOVER};
        }
        .hexleToday {
          padding: 4px 0;
          border: none;
          border-radius: 10px;
          background: none;
          cursor: pointer;
          font: inherit;
        }
        .hexleToday:hover {
          background: #eef6f8;
        }
        .hexleLinks {
          display: flex;
          justify-content: center;
          gap: 4px;
        }
        .hexleActions {
          margin: 18px auto 4px;
        }
        .hexleToast {
          position: fixed;
          top: 70px;
          left: 50%;
          transform: translateX(-50%);
          z-index: 10001;
          background: #333;
          color: #fff;
          padding: 12px 16px;
          border-radius: 8px;
          font-family: sans-serif;
          font-size: 14px;
          font-weight: bold;
          box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25);
          animation: popupFadeIn 0.2s ease forwards;
          pointer-events: none;
          white-space: nowrap;
        }
      `}</style>
    </>
  );
}
