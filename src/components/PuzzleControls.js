// src/components/PuzzleControls.js
"use client";

import React from "react";
import { LuUndo2, LuRotateCcw } from "react-icons/lu";

const BUTTONS = [
  { action: "undo", label: "Undo", keyName: "Z", Icon: LuUndo2 },
  { action: "reset", label: "Reset", keyName: "R", Icon: LuRotateCcw },
];

/**
 * Undo / Reset buttons under the puzzle board. Where there's a mouse or trackpad (so most
 * likely a keyboard too) each one shows its shortcut as a keycap; on touch screens, an icon.
 * Both are always in the markup and CSS picks one, so server and client render the same.
 */
export default function PuzzleControls({ canUndo, canReset, onUndo, onReset }) {
  const enabled = { undo: canUndo, reset: canReset };
  const handlers = { undo: onUndo, reset: onReset };

  return (
    <div className="controls">
      {BUTTONS.map(({ action, label, keyName, Icon }) => (
        <button
          key={action}
          type="button"
          className="control"
          onClick={handlers[action]}
          disabled={!enabled[action]}
          aria-keyshortcuts={keyName}
        >
          <span className="key" aria-hidden="true">{keyName}</span>
          <span className="icon" aria-hidden="true">
            <Icon />
          </span>
          {label}
        </button>
      ))}

      <style jsx>{`
        .controls {
          display: flex;
          justify-content: center;
          gap: 10px;
        }
        /* Quiet on purpose: a faint tint of the page's teal, not a bright button */
        .control {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          height: 38px;
          padding: 0 14px 0 11px;
          border: 1px solid rgba(6, 64, 75, 0.14);
          border-radius: 8px;
          background: rgba(6, 64, 75, 0.06);
          color: #06404b;
          font-family: sans-serif;
          font-size: 16px;
          font-weight: 500;
          white-space: nowrap;
          cursor: pointer;
          -webkit-tap-highlight-color: transparent;
          transition: background-color 0.15s ease, opacity 0.15s ease, transform 0.1s ease;
        }
        .control:active:not(:disabled) {
          background: rgba(6, 64, 75, 0.14);
          transform: scale(0.96);
        }
        .control:disabled {
          opacity: 0.55;
          cursor: default;
        }
        .control:focus-visible {
          outline: 2px solid #06404b;
          outline-offset: 2px;
        }
        .icon {
          display: flex;
          font-size: 18px;
        }
        .key {
          display: none;
          align-items: center;
          justify-content: center;
          box-sizing: border-box;
          width: 20px;
          height: 20px;
          padding: 0;
          border: 1px solid rgba(6, 64, 75, 0.3);
          border-bottom-width: 2px;
          border-radius: 4px;
          background: rgba(255, 255, 255, 0.2);
          color: #06404b;
          font-size: 11px;
          font-weight: bold;
          line-height: 1;
        }
        /* Phones turned sideways have little height to spare */
        @media (max-height: 500px) {
          .control {
            height: 32px;
            font-size: 14px;
          }
          .icon {
            font-size: 16px;
          }
        }
        /* Mouse / trackpad: the shortcut key instead of the icon */
        @media (hover: hover) and (pointer: fine) {
          .control:hover:not(:disabled) {
            background: rgba(6, 64, 75, 0.11);
          }
          .icon {
            display: none;
          }
          .key {
            display: inline-flex;
          }
        }
      `}</style>
    </div>
  );
}
