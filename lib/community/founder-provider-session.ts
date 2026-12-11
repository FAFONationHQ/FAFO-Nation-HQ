import type { FounderBrowserSession } from "../../components/community/FounderAccountPanel";

type ProviderSession = {
  loaded: boolean;
  signedIn: boolean;
  sessionId?: string | null;
  userId?: string | null;
  sessionUserId?: string | null;
  sessionStatus?: string;
  impersonated: boolean;
  readToken: () => Promise<string | null>;
};

export function bindFounderProviderSession(
  s: ProviderSession,
): FounderBrowserSession | null {
  if (
    s.loaded !== true ||
    s.signedIn !== true ||
    s.impersonated !== false ||
    s.sessionStatus !== "active" ||
    typeof s.sessionId !== "string" ||
    !s.sessionId.trim() ||
    typeof s.userId !== "string" ||
    !s.userId.trim() ||
    s.userId !== s.sessionUserId ||
    typeof s.readToken !== "function"
  ) return null;

  const readToken = s.readToken;

  return Object.freeze({
    sessionKey: JSON.stringify([s.userId, s.sessionId]),
    getToken: async () => {
      try { return await readToken(); }
      catch { return null; }
    },
  });
}