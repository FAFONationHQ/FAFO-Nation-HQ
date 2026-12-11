"use client";

import React, {
  useRef,
  useState,
  type FormEvent,
} from "react";

import {
  createMemberAccountClient,
  type BrowserDashboardResult,
} from "../../lib/community/member-account-client";

import {
  MemberDashboard,
} from "./MemberDashboard";

export type FounderBrowserSession = Readonly<{
  sessionKey: string;
  getToken: () => Promise<string | null>;
}>;

type AccountState =
  | "IDLE"
  | "REGISTERING"
  | "LOADING"
  | "REGISTERED"
  | "ALREADY_REGISTERED"
  | "DENIED"
  | "UNAVAILABLE"
  | "LIMITED"
  | "CONFLICT"
  | "AVAILABLE";

const messages: Readonly<Record<AccountState, string>> =
  Object.freeze({
    IDLE: "Register your founder membership or access your existing account.",
    REGISTERING: "Verifying registration...",
    LOADING: "Verifying membership...",
    REGISTERED: "Founder membership confirmed. Membership #000001.",
    ALREADY_REGISTERED: "Your founder membership already exists. Membership #000001.",
    DENIED: "Access could not be verified. Confirm your authenticated session.",
    UNAVAILABLE: "Account services are temporarily unavailable.",
    LIMITED: "Request allowance reached. Try again later.",
    CONFLICT: "Registration could not be completed. Your existing membership has not been replaced.",
    AVAILABLE: "Membership verified.",
  });

const buttonStyle =
  "rounded border border-[#D4AF37] px-5 py-3 font-semibold text-[#D4AF37] hover:bg-white/10 disabled:opacity-40";

const fieldStyle =
  "w-full rounded border border-zinc-600 bg-black px-4 py-3 text-white";

function AuthenticatedFounderPanel({
  session,
}: {
  session: FounderBrowserSession;
}) {
  const [state, setState] = useState<AccountState>("IDLE");

  const [dashboard, setDashboard] = useState<
    Extract<BrowserDashboardResult, { status: "AVAILABLE" }> | null
  >(null);

  const inFlight = useRef(false);

  const busy =
    state === "REGISTERING" || state === "LOADING";

  async function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (inFlight.current) return;

    const form = event.currentTarget;
    const fields = new FormData(form);
    const callsign = fields.get("callsign");
    const birthDate = fields.get("birthDate");

    form.reset();
    setDashboard(null);

    if (
      typeof callsign !== "string" ||
      typeof birthDate !== "string"
    ) {
      setState("DENIED");
      return;
    }

    inFlight.current = true;
    setState("REGISTERING");

    try {
      const client = createMemberAccountClient(session.getToken);
      const result = await client.registerFounder(callsign, birthDate);

      setState(result.status);
    } catch {
      setState("UNAVAILABLE");
    } finally {
      inFlight.current = false;
    }
  }

  async function readDashboard() {
    if (inFlight.current) return;

    inFlight.current = true;
    setDashboard(null);
    setState("LOADING");

    try {
      const client = createMemberAccountClient(session.getToken);
      const result = await client.readDashboard();

      if (result.status === "AVAILABLE") {
        setDashboard(result);
      }

      setState(result.status);
    } catch {
      setState("UNAVAILABLE");
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <section
      aria-labelledby="founder-account-heading"
      className="mx-auto max-w-3xl space-y-6 rounded-xl border border-[#D4AF37]/40 bg-zinc-950 p-6 text-white"
    >
      <header>
        <p className="font-semibold uppercase tracking-widest text-[#D4AF37]">
          FAFO Nation™
        </p>
        <h1
          id="founder-account-heading"
          className="mt-2 text-3xl font-bold"
        >
          Founder Account
        </h1>
        <p className="mt-2 text-zinc-400">
          Private founder commissioning
        </p>
      </header>

      <form
        onSubmit={register}
        autoComplete="off"
        className="space-y-4 border-t border-zinc-800 pt-5"
      >
        <h2 className="text-xl font-semibold">
          Founder Registration
        </h2>

        <label className="block space-y-2">
          <span>Callsign</span>
          <input
            name="callsign"
            type="text"
            required
            maxLength={128}
            disabled={busy}
            autoComplete="off"
            className={fieldStyle}
          />
        </label>

        <label className="block space-y-2">
          <span>Date of birth</span>
          <input
            name="birthDate"
            type="date"
            required
            disabled={busy}
            autoComplete="off"
            className={fieldStyle}
          />
        </label>

        <p className="text-sm text-zinc-400">
          Your membership is assigned by the server.
          Your date of birth is not displayed on the member dashboard.
        </p>

        <button
          type="submit"
          disabled={busy}
          className={buttonStyle}
        >
          Confirm Founder Registration
        </button>
      </form>

      <div className="border-t border-zinc-800 pt-5">
        <button
          type="button"
          disabled={busy}
          onClick={readDashboard}
          className={buttonStyle}
        >
          Open Member Headquarters
        </button>
      </div>

      <p role="status" aria-live="polite" className="text-zinc-300">
        {messages[state]}
      </p>

      {dashboard && state === "AVAILABLE" && (
        <div className="space-y-4">
          <MemberDashboard result={dashboard} />

          <button
            type="button"
            className={buttonStyle}
            onClick={() => {
              setDashboard(null);
              setState("IDLE");
            }}
          >
            Close Private Dashboard
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * Presentation boundary only.
 *
 * The provider adapter must supply the current session key
 * and remove the session on sign-out, account switch or
 * loss of verified provider state.
 *
 * Session keys are not server authorization.
 * Every operation requires existing server verification.
 */
export function FounderAccountPanel({
  session,
}: {
  session: FounderBrowserSession | null;
}) {
  if (!session || !session.sessionKey.trim()) {
    return (
      <section className="mx-auto max-w-3xl rounded-xl border border-zinc-700 bg-black p-6 text-white">
        <h1 className="text-2xl font-bold">
          FAFO Nation™ Founder Account
        </h1>
        <p role="status" className="mt-3 text-zinc-400">
          An authenticated session is required.
        </p>
      </section>
    );
  }

  return (
    <AuthenticatedFounderPanel
      key={session.sessionKey}
      session={session}
    />
  );
}