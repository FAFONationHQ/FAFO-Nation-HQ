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
  if (!deployment) {
    const synthetic: NodeJS.ProcessEnv = {
      NODE_ENV: "production",
      VERCEL_ENV: "production",
      NRDC_FOUNDER_COMMISSIONING: "FOUNDER_ONLY",
      NRDC_FOUNDER_DATABASE_URL:
        "postgresql://fafo_founder_runtime:synthetic@ep-snowy-haze-att2xcla.c-9.us-east-1.aws.neon.tech/neondb?schema=public&sslmode=require&sslaccept=strict&channel_binding=require",
      NRDC_FOUNDER_SUBJECT: "user_synthetic_founder",
      NRDC_FOUNDER_CLERK_PUBLIC_KEY:
        "pk_live_" + Buffer.from("clerk.fafonationhq.com$").toString("base64"),
      NRDC_FOUNDER_CLERK_SECRET_KEY: "sk_live_SYNTHETIC_ONLY",
    };

    const baseline = !!readFounderDeployment(synthetic);

    const checks = Object.keys(synthetic).map((key) => ({
      key,
      result: !baseline
        ? "BASELINE_INVALID"
        : !process.env[key]
          ? "MISSING"
          : readFounderDeployment({
              ...synthetic,
              [key]: process.env[key],
            })
            ? "PASS"
            : "FAIL",
    }));

    console.warn(
      "NRDC_FOUNDER_CONFIG_CHECK " +
        JSON.stringify({ baseline, checks }),
    );

    notFound();
  }

  return (
    <main className="min-h-screen bg-black px-5 py-16 text-white">
      <div className="mx-auto max-w-3xl space-y-8">
        <h1 className="text-3xl font-black uppercase text-[#D4AF37]">
          FAFO Nation™ Founder Account
        </h1>
        <FounderClerkAccount
          publishableKey={deployment.configuration.publishableKey}
        />
      </div>
    </main>
  );
}
