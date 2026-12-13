"use client";

import { useState } from "react";
import {
  ClerkProvider, SignInButton,
  useAuth, useClerk, useSession,
} from "@clerk/nextjs";
import { bindFounderProviderSession } from "../../lib/community/founder-provider-session";
import { FounderAccountPanel } from "./FounderAccountPanel";
import { FounderSecurityPanel } from "./FounderSecurityPanel";

const accountPath = "/account/founder";

function ConnectedFounderAccount({ enrollmentEnabled }: { enrollmentEnabled: boolean }) {
  const auth = useAuth();
  const current = useSession();
  const clerk = useClerk();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  if (!auth.isLoaded || !current.isLoaded) {
    return <p role="status">Loading secure session...</p>;
  }

  if (!auth.isSignedIn || !current.isSignedIn || !current.session) {
    return (
      <section className="space-y-5 p-6 text-white">
        <FounderAccountPanel session={null} />
        <SignInButton mode="modal"
          forceRedirectUrl={accountPath}
          fallbackRedirectUrl={accountPath}>
          <button type="button" className="rounded border px-5 py-3 text-[#D4AF37]">
            Sign In
          </button>
        </SignInButton>
      </section>
    );
  }

  const active = current.session;
  const sessionId = active.id;
  const userId = active.user?.id;

  const session = bindFounderProviderSession({
    loaded: true,
    signedIn: true,
    sessionId: auth.sessionId === sessionId ? sessionId : null,
    userId: auth.userId,
    sessionUserId: userId,
    sessionStatus: active.status,
    impersonated: auth.actor != null,
    readToken: async () => {
      const before = clerk.session;
      if (
        before?.id !== sessionId ||
        before.user?.id !== userId ||
        before.status !== "active"
      ) return null;

      const token = await before.getToken({ skipCache: true });
      const after = clerk.session;

      if (
        after?.id !== sessionId ||
        after.user?.id !== userId ||
        after.status !== "active"
      ) return null;

      return token;
    },
  });

  async function signOut() {
    setBusy(true);
    setFailed(false);
    try {
      await clerk.signOut({ sessionId, redirectUrl: accountPath });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4">
      <FounderAccountPanel session={busy || failed ? null : session} />
      {!busy && !failed && session && (
        <FounderSecurityPanel key={session.sessionKey} session={session} enrollmentEnabled={enrollmentEnabled} />
      )}
      <button type="button" disabled={busy} onClick={signOut}
        className="rounded border px-5 py-3 text-white">
        {busy ? "Signing out..." : "Sign Out"}
      </button>
      {failed && <p role="alert">Sign-out failed. Please try again.</p>}
    </section>
  );
}

export function FounderClerkAccount({ publishableKey, enrollmentEnabled = false }: {
  publishableKey: string;
  enrollmentEnabled?: boolean;
}) {
  if (!publishableKey.startsWith("pk_live_")) {
    return <FounderAccountPanel session={null} />;
  }
  return (
    <ClerkProvider publishableKey={publishableKey}
      signInForceRedirectUrl={accountPath}
      signInFallbackRedirectUrl={accountPath}
      afterSignOutUrl={accountPath}>
      <ConnectedFounderAccount enrollmentEnabled={enrollmentEnabled} />
    </ClerkProvider>
  );
}