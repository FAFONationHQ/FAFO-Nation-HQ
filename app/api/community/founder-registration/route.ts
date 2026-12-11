import {
  communityAccountRoutes,
} from "../../../../lib/foundation/community-account-routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
): Promise<Response> {
  return communityAccountRoutes.registration(request);
}