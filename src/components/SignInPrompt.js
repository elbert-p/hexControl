// src/components/SignInPrompt.js
import React from "react";
import GoogleSignInButton from "./GoogleSignInButton";

/**
 * Why to sign in, then the Google button (`onBeforeSignIn` runs before the redirect). The
 * same message everywhere: the header's Sign In popup and the archive's.
 */
export default function SignInPrompt({ onBeforeSignIn }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
      <div
        style={{
          fontFamily: "sans-serif",
          fontSize: "18px",
          paddingTop: "8px",
          lineHeight: 1.5,
          textAlign: "center",
        }}
      >
        Sign in to play every past Hexle,
        <br />
        and store your progress across devices.
      </div>
      <GoogleSignInButton onBeforeSignIn={onBeforeSignIn} />
    </div>
  );
}
