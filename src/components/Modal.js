// src/components/Modal.js
"use client";

import React, { useEffect, useRef } from "react";
import { FiX } from "react-icons/fi";

// Open modals, most recent last, so Escape only closes the one on top.
const openModals = [];

/**
 * A popup card over a faded backdrop (the shared .overlayContainer / .overlayBox look) with
 * the round close button in its corner. Closes on the backdrop, the button or Escape.
 * `className` styles the card; `title` (with an optional `titleIcon`) adds a heading.
 */
export default function Modal({ title, titleIcon, onClose, className = "", closeLabel = "Close", children }) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const entry = {};
    openModals.push(entry);
    const onKey = (e) => {
      if (e.key === "Escape" && openModals[openModals.length - 1] === entry) onCloseRef.current?.();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      openModals.splice(openModals.indexOf(entry), 1);
    };
  }, []);

  return (
    <div className="overlayContainer" onClick={onClose}>
      <div className={`overlayBox modalBox ${className}`} onClick={(e) => e.stopPropagation()}>
        {title && (
          <h2 className="overlayHeading modalHeading">
            {title}
            {titleIcon}
          </h2>
        )}
        {children}
        <button className="overlayClose" onClick={onClose} aria-label={closeLabel}>
          <FiX color="#333" style={{ strokeWidth: "4" }} />
        </button>
      </div>
    </div>
  );
}
