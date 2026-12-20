// src/components/DailyButton.js
"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FiArchive, FiCalendar, FiCheckCircle } from "react-icons/fi";
import { useAuth } from "../context/AuthContext";
import { useArchive } from "../context/ArchiveContext";
import {
  HEXLE_ARCHIVE_COLOR,
  HEXLE_ARCHIVE_HOVER,
  HEXLE_BEGINNER_COLOR,
  HEXLE_BEGINNER_HOVER,
  HEXLE_FULL_COLOR,
  HEXLE_FULL_HOVER,
} from "../app/difficultyStyles";
import {
  BEGINNER_COUNT,
  DAILY_COUNT,
  HEXLE_MODES,
  formatTime,
  getArchiveDays,
  getHexleNumber,
  getHexleStats,
  getTodayKey,
  loadDailyState,
  prefetchDailyMaps,
  recordCompletion,
  versionProgress,
} from "../app/hexle/daily";

/**
 * Level Select banners for today's Hexle: the full gauntlet (orange), plus a smaller second
 * banner: the green Beginner (its first 3 puzzles) until the full one is done, then the
 * purple Hexle Archive. The daily ones go play → continue → complete.
 */
export default function DailyButton() {
  const router = useRouter();
  const { localDataVersion, session, authReady } = useAuth();
  const { openArchive } = useArchive();
  const [info, setInfo] = useState(null);

  useEffect(() => {
    const todayKey = getTodayKey();
    const state = loadDailyState(todayKey);
    // Make sure a finished version counts toward the streak shown here, even if it was
    // finished before Beginner existed or on another device (no-op if already recorded).
    recordCompletion(state);
    setInfo({
      number: getHexleNumber(todayKey),
      full: versionProgress(state, DAILY_COUNT),
      beginner: versionProgress(state, BEGINNER_COUNT),
      streak: getHexleStats(todayKey).currentStreak, // shared by both versions
      // Past days whose full Hexle is still to be finished.
      toPlay: getArchiveDays().filter((day) => !day.isToday && !day.full.done).length,
    });
    // Warm up today's puzzles so they're ready by the time the player clicks.
    prefetchDailyMaps(todayKey);
  }, [localDataVersion]);

  if (!info) return null;

  const { number, full, beginner, streak, toPlay } = info;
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
    // Narrow phones: a shorter version, so it fits on one line beside the full Hexle banner.
    shortTitle: "Beginner",
    shortSubtitle: beginner.done
      ? formatTime(beginner.total)
      : beginner.started
      ? `${beginner.solved}/${BEGINNER_COUNT} solved`
      : "First three levels",
  };

  // The archive is for signed-in players (signed-out ones get a sign-in prompt on click).
  const archiveBanner = {
    title: "Hexle Archive",
    subtitle:
      !session && authReady
        ? "Sign in to play"
        : toPlay > 0
        ? `${toPlay} past Hexle${toPlay === 1 ? "" : "s"} to play`
        : "All caught up",
    // Narrow phones: shorter, like the Beginner banner
    shortTitle: "Archive",
    shortSubtitle:
      !session && authReady
        ? "Sign in"
        : toPlay > 0
        ? `${toPlay} Hexle${toPlay === 1 ? "" : "s"}`
        : "Caught up",
  };

  return (
    <div className="dailyRow">
      <Banner
        {...fullBanner}
        done={full.done}
        fresh={!full.started}
        variant="full"
        onClick={() => router.push(HEXLE_MODES.full.path)}
      />
      {/* Beginner is just the first puzzles, so once the full Hexle is done the archive takes its place. */}
      {full.done ? (
        <Banner
          {...archiveBanner}
          icon={<FiArchive />}
          variant="archive"
          compact
          onClick={() => openArchive({ mode: HEXLE_MODES.full.id })}
        />
      ) : (
        <Banner
          {...beginnerBanner}
          done={beginner.done}
          variant="beginner"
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

/**
 * `variant`: "full" (orange), "beginner" (green) or "archive" (purple).
 * `shortTitle` / `shortSubtitle` (optional) replace the text on narrow phones.
 */
function Banner({
  title,
  subtitle,
  shortTitle,
  shortSubtitle,
  done = false,
  fresh = false,
  variant,
  compact = false,
  icon,
  onClick,
}) {
  // With short text, both versions are rendered and CSS shows one (so server and client
  // markup match). Kept inline in the JSX below: styled-jsx doesn't scope elements built
  // in helper functions.
  return (
    <>
      <button
        className={`dailyButton ${variant} ${done ? "done" : fresh ? "fresh" : ""} ${
          compact ? "compact" : ""
        }`}
        onClick={onClick}
      >
        <span className="dailyIcon">{done ? <FiCheckCircle /> : icon ?? <FiCalendar />}</span>
        <span className="dailyText">
          <span className="dailyTitle">
            {shortTitle ? (
              <>
                <span className="long">{title}</span>
                <span className="short">{shortTitle}</span>
              </>
            ) : (
              title
            )}
          </span>
          <span className="dailySubtitle">
            {shortSubtitle ? (
              <>
                <span className="long">{subtitle}</span>
                <span className="short">{shortSubtitle}</span>
              </>
            ) : (
              subtitle
            )}
          </span>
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
          background-color: ${HEXLE_BEGINNER_COLOR};
          color: #fff;
          cursor: pointer;
          font-family: sans-serif;
          box-shadow: 0 3px 10px rgba(0, 0, 0, 0.15);
          transition: background-color 0.3s ease, transform 0.15s ease;
          user-select: none;
        }
        .dailyButton:hover {
          background-color: ${HEXLE_BEGINNER_HOVER};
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
        .dailyButton.archive {
          background-color: ${HEXLE_ARCHIVE_COLOR};
        }
        .dailyButton.archive:hover {
          background-color: ${HEXLE_ARCHIVE_HOVER};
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
        .short {
          display: none;
        }
        /* Too narrow for both banners' full text on one line */
        @media (max-width: 480px) {
          .long {
            display: none;
          }
          .short {
            display: inline;
          }
        }
      `}</style>
    </>
  );
}
