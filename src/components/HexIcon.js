// src/components/HexIcon.js
"use client";

import React from "react";

const CORNERS = [[50, 0], [93, 25], [93, 75], [50, 100], [7, 75], [7, 25]];
const APOTHEM = 43; // from the center to each side
/** The hexagon's corners, with every side moved `offset` units out from the center. */
const hexPoints = (offset = 0) => {
  const scale = 1 + offset / APOTHEM;
  return CORNERS.map(([x, y]) => `${50 + (x - 50) * scale},${50 + (y - 50) * scale}`).join(" ");
};
const RING_SHARE = 0.7; // of the outline's width

/**
 * Small pointy-top hexagon icon with optional centered blocky text. `ringColor` draws a
 * thinner line along the outer edge of the outline (e.g. the archive's best day).
 */
export default function HexIcon({
  text,
  color = "#ffdf88",
  strokeColor = "#333",
  size = 40,
  textColor = "#333",
  fontSize = "18",
  strokeWidth = "8",
  ringColor,
}) {
  const outlineWidth = Number(strokeWidth);
  const ringWidth = outlineWidth * RING_SHARE;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      style={{ verticalAlign: "middle", flexShrink: 0 }}
      overflow="visible"
    >
      <polygon points={hexPoints()} fill={color} stroke={strokeColor} strokeWidth={strokeWidth} />
      {ringColor && (
        // Centered where its outer edge lines up with the outline's.
        <polygon
          points={hexPoints((outlineWidth - ringWidth) / 2)}
          fill="none"
          stroke={ringColor}
          strokeWidth={ringWidth}
        />
      )}
      {text !== undefined && text !== null && text !== "" && (
        <text
          x="50"
          y="50"
          fontSize={fontSize}
          fill={textColor}
          textAnchor="middle"
          dominantBaseline="central"
          fontFamily="sans-serif" // Blocky font
          stroke="none"
          fontWeight="900"
        >
          {text}
        </text>
      )}
    </svg>
  );
}
