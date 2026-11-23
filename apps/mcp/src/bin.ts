#!/usr/bin/env tsx
/**
 * Run the Kash MCP server. Environment: KASH_URL (the Kash base URL), KASH_TOKEN (a personal
 * access token from Settings), KASH_MCP_TRANSPORT=stdio|http (default stdio), KASH_MCP_PORT.
 */
import { createServer } from "node:http";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createApiClient } from "@kash/api-client";
import { createKashMcpServer } from "./server";

const url = process.env.KASH_URL;
const token = process.env.KASH_TOKEN;
if (!url || !token) {
  console.error("Set KASH_URL and KASH_TOKEN.");
  process.exit(2);
}
const client = createApiClient({
  baseUrl: url.replace(/\/$/, ""),
  headers: () => ({ authorization: `Bearer ${token}` }),
});

if (process.env.KASH_MCP_TRANSPORT === "http") {
  const port = Number(process.env.KASH_MCP_PORT ?? 3333);
  // Stateless: a fresh server and transport per request.
  createServer(async (req, res) => {
    const server = createKashMcpServer({ client });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res);
  }).listen(port, "127.0.0.1", () =>
    console.error(`Kash MCP listening on http://127.0.0.1:${port}`),
  );
} else {
  await createKashMcpServer({ client }).connect(new StdioServerTransport());
}
