import {
  productionCommunityAccountRoutes,
} from "../../../../lib/foundation/founder-deployment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
): Promise<Response> {
  return productionCommunityAccountRoutes.registration(request);
}
