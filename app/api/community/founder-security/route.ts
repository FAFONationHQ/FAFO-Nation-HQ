import { productionFounderSecurity } from "../../../../lib/foundation/founder-deployment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return productionFounderSecurity(request);
}
