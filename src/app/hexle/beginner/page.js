// app/hexle/beginner/page.js — the Beginner Hexle (the first 3 puzzles of today's Hexle); `?date=YYYY-MM-DD` plays a past day from the archive
import { Suspense } from "react";
import HexleGame from "../HexleGame";

export default function BeginnerHexlePage() {
  // HexleGame reads ?date= (useSearchParams), which needs a Suspense boundary on a static page.
  return (
    <Suspense fallback={null}>
      <HexleGame mode="beginner" />
    </Suspense>
  );
}
