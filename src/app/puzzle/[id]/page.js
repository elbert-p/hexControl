// app/puzzle/[id]/page.js
"use client";

import React, { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
// import puzzles from "../../puzzleData"; 
import { usePuzzles } from "../../../context/puzzleContext";
import HexPuzzleWrapper from "../../../components/HexPuzzleWrapper"; // Adjust path as necessary
import PuzzleHeader  from "../../../components/PuzzleHeader"; // Added import for PuzzleHeader
import { colorScheme } from "../../difficultyStyles";
import CenteredStage from "../../../components/CenteredStage";
import DailyButton from "../../../components/DailyButton";
import { isUnlocked } from "../../unlocks";

const TUTORIAL_ID = "0";

export default function PuzzlePage() {
  const params = useParams();
  const puzzleId = decodeURIComponent(params.id);
  const router = useRouter();
  const { puzzles } = usePuzzles();

  // Find the puzzle with this ID
  const puzzle = puzzles.find((p) => p.id === puzzleId);

  const [hasChecked, setHasChecked] = useState(false);

  useEffect(() => {
    // Unknown level (a typo or an old link): go to Level Select instead of a blank page.
    if (!puzzle) {
      router.replace("/puzzle-select");
      return;
    }

    let completed = [];
    try {
      completed = JSON.parse(localStorage.getItem("completedPuzzles") || "[]");
    } catch (error) {
      console.error("Error parsing completedPuzzles from localStorage:", error);
    }

    // Locked levels go to Level Select (which sends brand-new players on to Level 0).
    // replace, not push, so Back doesn't return to the locked link and bounce again.
    if (isUnlocked(puzzle, completed, puzzles)) {
      setHasChecked(true);
    } else {
      router.replace("/puzzle-select");
    }
  }, [puzzle, puzzles, router]);

  if (!puzzle || !hasChecked) {
    return null;//<div>No puzzle found with ID: {puzzleId}</div>;
  }
  const board = (
    <HexPuzzleWrapper
      mapData={puzzle.mapData}
      colorToWin={puzzle.colorToWin}
      colorScheme = {colorScheme[puzzle.difficulty]}
      regionSize={puzzle.regionSize}
      puzzleId={puzzle.id}
      sizeMultiplier={puzzle.sizeMultiplier}
    />
  );

  return (
    <div
      style={{
        width: "100dvw",
        height: "100svh",
        backgroundColor: "#c6e2e9", // Same background as puzzle-select page
        display: "flex",
        flexDirection: "column", // Stack children vertically
        alignItems: "center", // Center children horizontally
      }}
    >
      <PuzzleHeader puzzleId={puzzleId} />
      {puzzle.id === TUTORIAL_ID ? (
        // New players start here (Level Select redirects until a level is done), so show
        // the daily Hexle banner too — above the puzzle, without moving it off-center.
        <CenteredStage
          boxSelector=".dynamicWrapper"
          top={
            <div style={{ display: "flex", justifyContent: "center", padding: "14px 10px 0" }}>
              <DailyButton />
            </div>
          }
        >
          {board}
        </CenteredStage>
      ) : (
        board
      )}
    </div>
  );
}
