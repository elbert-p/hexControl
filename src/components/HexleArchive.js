// src/components/HexleArchive.js
"use client";

import React, { useEffect, useMemo, useState } from "react";
import { FiChevronLeft, FiChevronRight } from "react-icons/fi";
import Modal from "./Modal";
import HexIcon from "./HexIcon";
import { useAuth } from "../context/AuthContext";
import {
  HEXLE_BEGINNER_COLOR,
  HEXLE_BEST_GOLD,
  HEXLE_BEST_TEXT,
  HEXLE_DONE_OUTLINE,
  HEXLE_FULL_COLOR,
} from "../app/difficultyStyles";
import {
  HEXLE_EPOCH,
  HEXLE_MODES,
  formatHexleDate,
  formatTime,
  getArchiveDays,
  getTodayKey,
  isDateKey,
  toDateKey,
} from "../app/hexle/daily";

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];
const DAY_FILL = "#ffdf88";
// The popup uses the Level Select background, so the days' white outlines show like on the map.
const ARCHIVE_BACKGROUND = "#c6e2e9";
const FAINT_WHITE = "rgba(255, 255, 255, 0.35)";

/** A day's outline (the same in both calendars): thick once the full Hexle is done, thin for the Beginner. */
const OUTLINES = {
  5: { color: HEXLE_DONE_OUTLINE, width: "13" },
  3: { color: HEXLE_DONE_OUTLINE, width: "6" },
  0: { color: "#fff", width: "8" },
};

const monthOf = (dateKey) => {
  const [year, month] = dateKey.split("-").map(Number);
  return year * 12 + (month - 1); // months since year 0, so stepping is just ±1
};
const monthStart = (m) => new Date(Math.floor(m / 12), m % 12, 1);

const loadDays = () => new Map(getArchiveDays().map((day) => [day.date, day]));

/**
 * The Hexle Archive: one month of Hexle days at a time, each a hex outlined by how far it was
 * finished, with a Hexle / Beginner switch for which version a click plays (or reviews).
 */
export default function HexleArchive({ initialMode = "full", initialMonth = null, onSelect, onClose }) {
  const { localDataVersion } = useAuth();
  const [todayKey] = useState(getTodayKey);
  const firstMonth = monthOf(HEXLE_EPOCH);
  const lastMonth = monthOf(todayKey);

  const [mode, setMode] = useState(HEXLE_MODES[initialMode] ? initialMode : "full");
  const [month, setMonth] = useState(() => {
    const m = monthOf(isDateKey(initialMonth) ? initialMonth : todayKey);
    return Math.min(Math.max(m, firstMonth), lastMonth);
  });
  const [days, setDays] = useState(loadDays);
  useEffect(() => setDays(loadDays()), [localDataVersion]);

  // Leading blanks for the weekday the month starts on, then each day's key.
  const cells = useMemo(() => {
    const start = monthStart(month);
    const length = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
    return [
      ...Array(start.getDay()).fill(null),
      ...Array.from({ length }, (_, i) => toDateKey(new Date(start.getFullYear(), start.getMonth(), i + 1))),
    ];
  }, [month]);

  // The fastest finish of the selected version, on any day (it may be in another month).
  const bestTotal = useMemo(() => {
    const totals = [...days.values()].filter((day) => day[mode].done).map((day) => day[mode].total);
    return totals.length ? Math.min(...totals) : null;
  }, [days, mode]);

  const beginner = mode === "beginner";
  const { count } = HEXLE_MODES[mode];
  const monthLabel = monthStart(month).toLocaleDateString(undefined, { month: "long", year: "numeric" });

  return (
    <Modal title="Hexle Archive" onClose={onClose} className="archiveBox" closeLabel="Close archive">
      <button
        type="button"
        role="switch"
        aria-checked={beginner}
        aria-label="Beginner Hexle"
        className={`archiveToggle ${beginner ? "on" : ""}`}
        onClick={() => setMode(beginner ? "full" : "beginner")}
      >
        <span className="archiveKnob" />
        <span className={`archiveToggleLabel ${beginner ? "" : "active"}`}>Hexle</span>
        <span className={`archiveToggleLabel ${beginner ? "active" : ""}`}>Beginner</span>
      </button>

      <div className="archiveMonth">
        <button
          className="archiveStep"
          onClick={() => setMonth((m) => m - 1)}
          disabled={month <= firstMonth}
          aria-label="Previous month"
        >
          <FiChevronLeft />
        </button>
        <span className="archiveMonthLabel">{monthLabel}</span>
        <button
          className="archiveStep"
          onClick={() => setMonth((m) => m + 1)}
          disabled={month >= lastMonth}
          aria-label="Next month"
        >
          <FiChevronRight />
        </button>
      </div>

      <div className="archiveGrid">
        {WEEKDAYS.map((d, i) => (
          <span key={`weekday-${i}`} className="archiveWeekday">
            {d}
          </span>
        ))}
        {cells.map((date, i) => {
          if (!date) return <span key={`blank-${i}`} />;
          const day = days.get(date);
          // Before Hexle #1, or still to come.
          if (!day) {
            return (
              <span key={date} className="archiveDay off" aria-hidden="true">
                <HexIcon color={FAINT_WHITE} strokeColor="transparent" size={40} />
                <span className="archiveCaption" />
              </span>
            );
          }
          const progress = day[mode];
          const outline = OUTLINES[day.finished];
          const caption = progress.done
            ? formatTime(progress.total)
            : progress.started
            ? `${progress.solved}/${count}`
            : "";
          const isBest = progress.done && progress.total === bestTotal;
          const status = isBest
            ? "finished, best time"
            : progress.done
            ? "finished"
            : progress.started
            ? "in progress"
            : "not played";
          return (
            <button
              key={date}
              className="archiveDay"
              onClick={() => onSelect(date, mode)}
              aria-label={`Hexle #${day.number}, ${formatHexleDate(date)}: ${status}`}
              title={`Hexle #${day.number}`}
            >
              <HexIcon
                text={Number(date.slice(8))}
                color={DAY_FILL}
                strokeColor={outline.color}
                strokeWidth={outline.width}
                ringColor={isBest ? HEXLE_BEST_GOLD : undefined}
                textColor="#333"
                size={40}
                fontSize="44"
              />
              <span className={`archiveCaption ${isBest ? "best" : ""}`}>{caption}</span>
            </button>
          );
        })}
      </div>

      <div className="archiveLegend">
        <span>Completed:</span>
        <span className="archiveLegendItem">
          <HexIcon color={DAY_FILL} strokeColor={OUTLINES[5].color} strokeWidth={OUTLINES[5].width} size={18} />
          Hexle
        </span>
        <span className="archiveLegendItem">
          <HexIcon color={DAY_FILL} strokeColor={OUTLINES[3].color} strokeWidth={OUTLINES[3].width} size={18} />
          Beginner
        </span>
      </div>

      <style jsx>{`
        :global(.overlayBox.archiveBox) {
          box-sizing: border-box;
          width: min(400px, calc(100vw - 40px));
          padding: 16px 14px 14px;
          background-color: ${ARCHIVE_BACKGROUND};
        }
        :global(.archiveBox .modalHeading) {
          margin-bottom: 12px;
        }
        .archiveToggle {
          position: relative;
          display: inline-grid;
          grid-template-columns: 1fr 1fr;
          padding: 2px;
          border-radius: 999px;
          border: 2px solid #fff;
          background: rgba(255, 255, 255, 0.6);
          cursor: pointer;
        }
        .archiveKnob {
          position: absolute;
          top: 2px;
          bottom: 2px;
          left: 2px;
          width: calc(50% - 2px);
          border-radius: 999px;
          background-color: ${HEXLE_FULL_COLOR};
          transition: transform 0.25s ease, background-color 0.25s ease;
        }
        .archiveToggle.on .archiveKnob {
          transform: translateX(100%);
          background-color: ${HEXLE_BEGINNER_COLOR};
        }
        .archiveToggleLabel {
          position: relative;
          padding: 4px 12px;
          font-family: sans-serif;
          font-size: 13px;
          font-weight: bold;
          color: #555;
          transition: color 0.25s ease;
        }
        .archiveToggleLabel.active {
          color: #fff;
        }
        .archiveMonth {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin: 14px 6px 8px;
        }
        .archiveMonthLabel {
          font-family: sans-serif;
          font-size: 18px;
          font-weight: bold;
          color: #333;
        }
        .archiveStep {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 32px;
          height: 32px;
          border-radius: 50%;
          border: none;
          background: none;
          font-size: 24px;
          color: #333;
          cursor: pointer;
          padding: 0;
        }
        .archiveStep:hover:not(:disabled) {
          background: ${FAINT_WHITE};
        }
        .archiveStep:disabled {
          color: #9dbdc5;
          cursor: default;
        }
        .archiveGrid {
          display: grid;
          grid-template-columns: repeat(7, minmax(0, 1fr));
          gap: 2px 2px;
          justify-items: center;
          padding: 8px 6px 6px;
          border-radius: 16px;
          outline: 2px solid #fff;
        }
        .archiveWeekday {
          font-family: sans-serif;
          font-size: 12px;
          font-weight: bold;
          color: #06404b;
          padding-bottom: 4px;
        }
        .archiveDay {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 4px;
          width: 100%;
          padding: 4px 0 2px;
          border: none;
          border-radius: 8px;
          background: none;
          font: inherit;
        }
        button.archiveDay {
          cursor: pointer;
        }
        button.archiveDay:hover {
          background: ${FAINT_WHITE};
        }
        .archiveCaption {
          min-height: 14px;
          font-family: sans-serif;
          font-size: 12px;
          font-weight: bold;
          line-height: 14px;
          color: #333;
        }
        .archiveCaption.best {
          color: ${HEXLE_BEST_TEXT};
        }
        .archiveLegend {
          display: flex;
          flex-wrap: wrap;
          justify-content: center;
          align-items: center;
          gap: 4px 12px;
          margin-top: 10px;
          font-family: sans-serif;
          font-size: 12px;
          color: #555;
        }
        .archiveLegendItem {
          display: flex;
          align-items: center;
          gap: 5px;
        }
        @media (max-width: 400px) {
          .archiveDay :global(svg:first-child) {
            width: 34px;
            height: 34px;
          }
        }
      `}</style>
    </Modal>
  );
}
