import * as React from "react";

import type {
  MemberDashboardResult,
} from "../../lib/foundation/community-member-dashboard";

type Props = Readonly<{
  result: MemberDashboardResult;
}>;

/**
 * Private member presentation only.
 * Receives an authorized, minimized dashboard projection.
 * Does not create accounts, authenticate users, grant
 * privileges or publish profile information.
 */
export function MemberDashboard({
  result,
}: Props): React.ReactElement {
  if (result.status !== "AVAILABLE") {
    return (
      <section
        aria-labelledby="member-dashboard-heading"
        className="mx-auto w-full max-w-6xl px-5 py-16 sm:px-10"
      >
        <div className="border border-red-600/40 bg-black p-8 text-white">
          <h1
            id="member-dashboard-heading"
            className="text-3xl font-black uppercase"
          >
            Member Dashboard
          </h1>
          <p role="status" className="mt-5 text-white/70">
            {result.status === "UNAVAILABLE"
              ? "Member services are temporarily unavailable."
              : "Your private member access is not currently available."}
          </p>
        </div>
      </section>
    );
  }

  const dashboard = result.dashboard;
  const founder =
    dashboard.membershipRecognition === "FOUNDING_MEMBER";

  return (
    <section
      aria-labelledby="member-dashboard-heading"
      className="mx-auto w-full max-w-6xl px-5 py-16 text-white sm:px-10 lg:py-24"
    >
      <div className="overflow-hidden border border-white/15 bg-black">
        <div className="border-b border-red-600/50 bg-[radial-gradient(circle_at_top_right,rgba(212,175,55,0.13),transparent_60%)] p-7 sm:p-12">
          <p className="text-xs font-black uppercase tracking-[0.3em] text-[#D4AF37]">
            FAFO Nation™
          </p>
          <h1
            id="member-dashboard-heading"
            className="mt-5 text-4xl font-black uppercase tracking-tight sm:text-6xl"
          >
            Member Headquarters
          </h1>
          <div className="mt-7 h-px w-20 bg-red-600" />
          <p className="mt-7 text-sm uppercase tracking-widest text-white/65">
            Welcome back
          </p>
          <p className="mt-2 break-words text-3xl font-bold text-white sm:text-4xl">
            {dashboard.callsign}
          </p>
        </div>

        <dl className="grid gap-px bg-white/15 sm:grid-cols-3">
          <div className="bg-black p-7 sm:p-9">
            <dt className="text-xs font-bold uppercase tracking-widest text-white/60">
              Membership Number
            </dt>
            <dd className="mt-4 break-all font-mono text-3xl font-bold tabular-nums text-[#D4AF37]">
              #{dashboard.membershipNumber}
            </dd>
          </div>

          <div className="bg-black p-7 sm:p-9">
            <dt className="text-xs font-bold uppercase tracking-widest text-white/60">
              Membership Recognition
            </dt>
            <dd className="mt-4 text-xl font-black uppercase text-[#D4AF37]">
              {founder ? "Founding Member" : "Member"}
            </dd>
          </div>

          <div className="bg-black p-7 sm:p-9">
            <dt className="text-xs font-bold uppercase tracking-widest text-white/60">
              Member Since
            </dt>
            <dd className="mt-4 text-xl font-bold tabular-nums">
              <time dateTime={dashboard.membershipSince}>
                {dashboard.membershipSince.slice(0, 10)}
              </time>
            </dd>
          </div>
        </dl>

        <aside className="border-t border-white/15 bg-black p-7 sm:p-9">
          <h2 className="text-sm font-black uppercase tracking-widest text-[#D4AF37]">
            Private Member Information
          </h2>
          <p className="mt-4 max-w-3xl text-sm leading-7 text-white/65">
            This dashboard displays your private membership information.
            Membership does not automatically publish your profile,
            location or personal information.
          </p>
        </aside>
      </div>
    </section>
  );
}