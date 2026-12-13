import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FounderClerkAccount } from "../../../components/community/FounderClerkAccount";
import { readFounderDeployment } from "../../../lib/foundation/founder-deployment";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const metadata: Metadata = {
  title: "Founder Account",
  robots: { index: false, follow: false },
};

export default function FounderPage() {
  const deployment = readFounderDeployment();
  if (!deployment) notFound();

  const enrollmentEnabled =
    process.env.NRDC_FOUNDER_SECURITY === "ENROLLMENT" &&
    /^[a-f0-9]{64}$/.test(
      process.env.NRDC_FOUNDER_ENROLLMENT_DIGEST ?? ""
    );

  return (
    <main className="min-h-screen bg-black px-5 py-16 text-white">
      <div className="mx-auto max-w-3xl space-y-8">
        <h1 className="text-3xl font-black uppercase text-[#D4AF37]">
          FAFO Nation™ Founder Account
        </h1>
        <FounderClerkAccount
          publishableKey={deployment.configuration.publishableKey}
          enrollmentEnabled={enrollmentEnabled}
        />
      </div>
    </main>
  );
}
