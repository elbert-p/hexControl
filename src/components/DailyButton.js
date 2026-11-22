// src/components/DailyButton.js
"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FiCalendar, FiCheckCircle } from "react-icons/fi";
import { useAuth } from "../context/AuthContext";
import { HEXLE_FULL_COLOR, HEXLE_FULL_HOVER } from "../app/difficultyStyles";
import {
  BEGINNER_COUNT,
  DAILY_COUNT,
  HEXLE_MODES,
  formatTime,
  getHexleNumber,
  getHexleStats,
  getTodayKey,
  isDailyDone,
  loadDailyState,
  prefetchDailyMaps,
  recordCompletion,
  totalTime,
} from "../app/hexle/daily";

/** Status of one Hexle version (the first `count` puzzles of today's shared progress). */
function versionInfo(state, count) {
  const times = state.times.slice(0, count);
  const solved = state.solutions.slice(0, count).filter(Boolean).length;
  return {
    done: isDailyDone(state, count),
    started: totalTime(times) > 0 || solved > 0,
    solved,
    total: totalTime(times),
  };
}

/**
 * Level Select banners for today's Hexle: the full gauntlet (orange), plus a smaller, green
 * Beginner banner (its first 3 puzzles) until the full one is done. Each goes play → continue
 * → complete.
 */
export default function DailyButton() {
  const router = useRouter();
  const { localDataVersion } = useAuth();
  const [info, setInfo] = useState(null);

  useEffect(() => {
    const todayKey = getTodayKey();
    const state = loadDailyState(todayKey);
    // Make sure a finished version counts toward the streak shown here, even if it was
    // finished before Beginner existed or on another device (no-op if already recorded).
    recordCompletion(state);
    setInfo({
      number: getHexleNumber(todayKey),
      full: versionInfo(state, DAILY_COUNT),
      beginner: versionInfo(state, BEGINNER_COUNT),
      streak: getHexleStats(todayKey).currentStreak, // shared by both versions
    });
    // Warm up today's puzzles so they're ready by the time the player clicks.
    prefetchDailyMaps(todayKey);
  }, [localDataVersion]);

  if (!info) return null;

  const { number, full, beginner, streak } = info;
  const doneSubtitle = (total) => `${formatTime(total)}${streak > 0 ? ` · 🔥 ${streak} day streak` : ""}`;

  const remaining = DAILY_COUNT - full.solved;
  const fullBanner = {
    title: full.done
      ? `Hexle #${number} Complete`
      : full.started
      ? `Continue Hexle #${number}`
      : `Daily Hexle #${number}`,
    subtitle: full.done
      ? doneSubtitle(full.total)
      : full.solved >= BEGINNER_COUNT
      ? `${formatTime(full.total)} · ${full.solved}/${DAILY_COUNT} · ${
          remaining === 1 ? "Finish the last harder one" : "Finish the two harder ones"
        }`
      : full.started
      ? `${formatTime(full.total)} · ${full.solved}/${DAILY_COUNT} solved`
      : `${DAILY_COUNT} puzzles · 1 clock`,
  };

  const beginnerBanner = {
    title: beginner.done ? "Beginner Complete" : beginner.started ? "Continue Beginner" : "Beginner Hexle",
    subtitle: beginner.done
      ? doneSubtitle(beginner.total)
      : beginner.started
      ? `${formatTime(beginner.total)} · ${beginner.solved}/${BEGINNER_COUNT} solved`
      : `First ${BEGINNER_COUNT} puzzles of Hexle #${number}`,
  };

  return (
    <div className="dailyRow">
      <Banner
        {...fullBanner}
        done={full.done}
        fresh={!full.started}
        full
        onClick={() => router.push(HEXLE_MODES.full.path)}
      />
      {/* Beginner is just the first puzzles, so it isn't needed once the full Hexle is done. */}
      {!full.done && (
        <Banner
          {...beginnerBanner}
          done={beginner.done}
          compact
          onClick={() => router.push(HEXLE_MODES.beginner.path)}
        />
      )}

      <style jsx>{`
        .dailyRow {
          display: flex;
          flex-wrap: wrap;
          justify-content: center;
          align-items: center;
          gap: 10px;
        }
      `}</style>
    </div>
  );
}

function Banner({ title, subtitle, done, fresh = false, full = false, compact = false, onClick }) {
  return (
    <>
      <button
        className={`dailyButton ${full ? "full" : ""} ${done ? "done" : fresh ? "fresh" : ""} ${
          compact ? "compact" : ""
        }`}
        onClick={onClick}
      >
        <span className="dailyIcon">{done ? <FiCheckCircle /> : <FiCalendar />}</span>
        <span className="dailyText">
          <span className="dailyTitle">{title}</span>
          <span className="dailySubtitle">{subtitle}</span>
        </span>
      </button>

      <style jsx>{`
        .dailyButton {
          display: flex;
          align-items: center;
          gap: 14px;
          padding: 10px 22px;
          border-radius: 14px;
          border: 4px solid #fff;
          background-color: #a3bf56;
          color: #fff;
          cursor: pointer;
          font-family: sans-serif;
          box-shadow: 0 3px 10px rgba(0, 0, 0, 0.15);
          transition: background-color 0.3s ease, transform 0.15s ease;
          user-select: none;
        }
        .dailyButton:hover {
          background-color: #8fae45;
        }
        .dailyButton:active {
          transform: scale(0.97);
        }
        .dailyButton.full {
          background-color: ${HEXLE_FULL_COLOR};
        }
        .dailyButton.full:hover {
          background-color: ${HEXLE_FULL_HOVER};
        }
        .dailyButton.fresh {
          animation: dailyPulse 1.8s ease-in-out infinite;
        }
        .dailyButton.done {
          background-color: #fff;
          border-color: #228b22;
          color: #228b22;
        }
        .dailyButton.done:hover {
          background-color: #f1f9f1;
        }
        .dailyIcon {
          display: flex;
          font-size: 30px;
        }
        .dailyText {
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          gap: 4px;
          text-align: left;
        }
        .dailyTitle {
          font-size: 18px;
          font-weight: bold;
        }
        .dailySubtitle {
          font-size: 12px;
          opacity: 0.9;
        }
        /* Beginner: a smaller box (same text size, so the two read as a pair). */
        .dailyButton.compact {
          padding: 5px 14px;
          gap: 10px;
          border-width: 3px;
        }
        .compact .dailyIcon {
          font-size: 22px;
        }
        .compact .dailyText {
          gap: 2px;
        }
        @keyframes dailyPulse {
          0%,
          100% {
            transform: scale(1);
          }
          50% {
            transform: scale(1.04);
          }
        }
        @media (max-width: 600px) {
          .dailyButton {
            padding: 8px 16px;
            gap: 10px;
          }
          .dailyIcon {
            font-size: 24px;
          }
          .dailyTitle {
            font-size: 15px;
          }
          .dailySubtitle {
            font-size: 11px;
          }
          .dailyButton.compact {
            padding: 4px 12px;
            gap: 8px;
          }
          .compact .dailyIcon {
            font-size: 20px;
          }
        }
      `}</style>
    </>
  );
}
