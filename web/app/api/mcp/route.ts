import { WebStandardStreamableHTTPServerTransport } from "../../../../mcp/src/http";
import { createHookproofServer } from "../../../../mcp/src/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  const server = createHookproofServer();
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}

function methodNotAllowed() {
  return Response.json({
    jsonrpc: "2.0",
    id: null,
    error: { code: -32000, message: "This stateless endpoint accepts POST only." },
  }, { status: 405, headers: { Allow: "POST" } });
}

export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;
