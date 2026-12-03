// app/hexle/page.js — the daily Hexle (all 5 puzzles); `?date=YYYY-MM-DD` plays a past day from the archive
import { Suspense } from "react";
import HexleGame from "./HexleGame";

export default function HexlePage() {
  // HexleGame reads ?date= (useSearchParams), which needs a Suspense boundary on a static page.
  return (
    <Suspense fallback={null}>
      <HexleGame mode="full" />
    </Suspense>
  );
}
