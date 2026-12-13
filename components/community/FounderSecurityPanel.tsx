"use client";

import { useRef, useState } from "react";
import {
  startRegistration,
  startAuthentication,
} from "@simplewebauthn/browser";
import type { FounderBrowserSession } from "./FounderAccountPanel";

type Purpose = "ENROLL" | "AUTHENTICATE";

export function FounderSecurityPanel({
  session,
  enrollmentEnabled = false,
}: { session: FounderBrowserSession; enrollmentEnabled?: boolean }) {
  const codeField = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function request(body: object) {
    const token = await session.getToken();
    if (!token) throw new Error("SESSION_REQUIRED");

    const response = await fetch("/api/community/founder-security", {
      method: "POST",
      cache: "no-store",
      credentials: "omit",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });

    const result = await response.json();
    if (!response.ok) throw new Error("VERIFICATION_DENIED");
    return result;
  }

  async function execute(purpose: Purpose) {
    if (inFlight.current || (purpose === "ENROLL" && !enrollmentEnabled)) return;
    const code = purpose === "ENROLL"
      ? codeField.current?.value.trim()
      : undefined;

    if (purpose === "ENROLL" && !/^[a-f0-9]{64}$/.test(code ?? "")) {
      setMessage("Enter your private enrollment code.");
      return;
    }

    if (codeField.current) codeField.current.value = "";
    inFlight.current = true;
    setBusy(true);
    setMessage("Verifying your secure session...");

    try {
      const begin = await request({
        action: "BEGIN", purpose, code,
      });

      if (begin.status !== "CHALLENGE_READY") {
        throw new Error("CHALLENGE_UNAVAILABLE");
      }

      const response = purpose === "ENROLL"
        ? await startRegistration({ optionsJSON: begin.options })
        : await startAuthentication({ optionsJSON: begin.options });

      const finish = await request({
        action: "FINISH", purpose, response, code,
      });

      if (finish.status === "ENROLLED") {
        setMessage("Device enrolled. Verify your device next.");
      } else if (finish.status === "DEVICE_VERIFIED") {
        setMessage("Device verified. Administrative commissioning remains separate.");
      } else {
        throw new Error("VERIFICATION_DENIED");
      }
    } catch {
      setMessage("Verification unsuccessful. Sign in again if your session has expired, then retry.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const style = "rounded border border-[#D4AF37] px-5 py-3 text-[#D4AF37] disabled:opacity-40";

  return (
    <section className="mx-auto max-w-3xl space-y-4 rounded-xl border border-[#D4AF37]/40 bg-zinc-950 p-6 text-white">
      <h2 className="text-xl font-bold">Founder Security</h2>
      <p>{enrollmentEnabled ? "Enroll or verify a secure device for privileged authentication." : "Verify your enrolled secure device for privileged authentication."}</p>
      {enrollmentEnabled && (
      <label className="block space-y-2">
        <span>Private enrollment code</span>
        <input ref={codeField} type="password" autoComplete="off"
          maxLength={64} disabled={busy}
          className="w-full rounded border border-zinc-600 bg-black p-3" />
      </label>
      )}
      <div className="flex flex-wrap gap-3">
        {enrollmentEnabled && (
          <button type="button" className={style} disabled={busy}
            onClick={() => execute("ENROLL")}>Enroll Secure Device</button>
        )}
        <button type="button" className={style} disabled={busy}
          onClick={() => execute("AUTHENTICATE")}>Verify Secure Device</button>
      </div>
      <p role="status" aria-live="polite">{message}</p>
    </section>
  );
}
