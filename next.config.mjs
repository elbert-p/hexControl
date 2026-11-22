import { PHASE_DEVELOPMENT_SERVER } from "next/constants.js";

/** @type {(phase: string) => import('next').NextConfig} */
export default function nextConfig(phase) {
  const dev = phase === PHASE_DEVELOPMENT_SERVER;
  return {
    crossOrigin: "anonymous",
    // Files named *.dev.js (the puzzle lab at /lab and its /api/lab routes) only exist
    // under `next dev`; production builds don't see them at all.
    pageExtensions: dev ? ["dev.js", "js", "jsx", "ts", "tsx"] : ["js", "jsx", "ts", "tsx"],
  };
}
