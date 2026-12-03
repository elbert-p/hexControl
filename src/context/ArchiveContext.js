// src/context/ArchiveContext.js
"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "./AuthContext";
import HexleArchive from "../components/HexleArchive";
import Modal from "../components/Modal";
import SignInPrompt from "../components/SignInPrompt";
import { HEXLE_ARCHIVE_COLOR, HEXLE_ARCHIVE_HOVER } from "../app/difficultyStyles";
import { hexleUrl } from "../app/hexle/daily";

// What to open once the player is back from signing in with Google (same tab, so
// sessionStorage survives the redirect). Ignored if sign-in was abandoned a while ago.
const PENDING_KEY = "hexleArchivePending";
const PENDING_TTL_MS = 10 * 60 * 1000;

const ArchiveContext = createContext({ openArchive: () => {} });

/**
 * The Hexle Archive, available on every page: `openArchive({ mode, month })` shows the
 * calendar ("full" or "beginner", on the month of the date key `month`), or — the archive
 * being for signed-in players — a sign-in prompt that opens the calendar after signing in.
 */
export function ArchiveProvider({ children }) {
  const router = useRouter();
  const { session, authReady } = useAuth();
  const signedIn = !!session;
  const [request, setRequest] = useState(null); // { mode, month } while open

  const openArchive = useCallback(({ mode = "full", month = null } = {}) => {
    setRequest({ mode, month });
  }, []);
  const close = useCallback(() => setRequest(null), []);

  // Back from signing in: open what was asked for before leaving.
  useEffect(() => {
    if (!authReady || !signedIn) return;
    let pending = null;
    try {
      pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) || "null");
      sessionStorage.removeItem(PENDING_KEY);
    } catch {
      return;
    }
    if (pending && Date.now() - pending.at < PENDING_TTL_MS) {
      setRequest({ mode: pending.mode, month: pending.month });
    }
  }, [authReady, signedIn]);

  const rememberRequest = () => {
    try {
      sessionStorage.setItem(PENDING_KEY, JSON.stringify({ ...request, at: Date.now() }));
    } catch {
      // Private mode etc.: they'll just have to reopen the archive.
    }
  };

  const handleSelect = (date, mode) => {
    setRequest(null);
    router.push(hexleUrl(mode, date));
  };

  const value = useMemo(() => ({ openArchive }), [openArchive]);

  return (
    <ArchiveContext.Provider value={value}>
      {children}
      {/* Rendered after the page, so it stacks above other popups (e.g. Hexle results). */}
      {request && authReady &&
        (signedIn ? (
          <HexleArchive
            initialMode={request.mode}
            initialMonth={request.month}
            onSelect={handleSelect}
            onClose={close}
          />
        ) : (
          <Modal title="Hexle Archive" onClose={close} className="archiveSignIn">
            <SignInPrompt onBeforeSignIn={rememberRequest} />
          </Modal>
        ))}
      <style jsx global>{`
        /* Every button that opens the archive is purple, like its Level Select banner. */
        .overlayButton.archiveButton {
          background-color: ${HEXLE_ARCHIVE_COLOR};
        }
        .overlayButton.archiveButton:hover {
          background-color: ${HEXLE_ARCHIVE_HOVER};
        }
        .overlayBox.archiveSignIn {
          max-width: 400px;
          padding: 15px 20px;
        }
        .archiveSignIn .modalHeading {
          margin-bottom: 5px;
        }
      `}</style>
    </ArchiveContext.Provider>
  );
}

export const useArchive = () => useContext(ArchiveContext);
