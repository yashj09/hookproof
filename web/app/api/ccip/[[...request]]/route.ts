import { isAddress, type Hex } from "viem";
import { handleCcipRequest } from "../../../../../ens/gateway/handler";
import { baseRpcUrl } from "@/lib/chain";

export const runtime = "nodejs";

type Context = { params: Promise<{ request?: string[] }> };

function unavailable(error: string) {
  return Response.json({ data: "0x", error }, { status: 503 });
}

async function respond(sender: unknown, data: unknown) {
  if (typeof sender !== "string" || !isAddress(sender, { strict: false }) ||
    typeof data !== "string" || !/^0x(?:[0-9a-f]{2})+$/i.test(data)) {
    return Response.json({ data: "0x" }, { status: 400 });
  }
  if (!process.env.GATEWAY_SIGNER_PRIVATE_KEY) {
    return unavailable("CCIP-Read gateway signer is not configured.");
  }
  if (!process.env.PROBE_VERIFIER_ADDRESS || !process.env.HOOKPROOF_WEB_URL) {
    return unavailable("CCIP-Read gateway requires PROBE_VERIFIER_ADDRESS and HOOKPROOF_WEB_URL.");
  }

  try {
    const url = await baseRpcUrl();
    // The shared handler reads its RPC configuration from the server environment.
    if (url) process.env.BASE_RPC_URL ??= url;
    const { body, status } = await handleCcipRequest({ sender, data: data as Hex });
    return Response.json(body, { status });
  } catch {
    return unavailable("CCIP-Read gateway is temporarily unavailable.");
  }
}

export async function GET(_request: Request, { params }: Context) {
  const { request } = await params;
  if (request?.length !== 2) return new Response(null, { status: 404 });
  const [sender, data] = request;
  return respond(sender, data.replace(/\.json$/, ""));
}

export async function POST(request: Request, { params }: Context) {
  if ((await params).request?.length) return new Response(null, { status: 404 });
  const body = await request.json().catch(() => null);
  return respond(body?.sender, body?.data);
}
