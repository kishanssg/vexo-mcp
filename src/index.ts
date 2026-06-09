#!/usr/bin/env node
/**
 * vexo-mcp — Unofficial / community MCP server for Vexo mobile analytics.
 *
 * Not affiliated with or endorsed by Vexo. Connects to Vexo's documented
 * export API using credentials YOU provide (API key or email/password); no
 * secrets are bundled or collected.
 *
 * Transport: stdio (for Claude Desktop and other MCP clients).
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { loadConfig, ConfigError } from "./config.js";
import { VexoClient } from "./vexo-client.js";
import { registerTools } from "./tools.js";

async function main(): Promise<void> {
  let cfg;
  try {
    cfg = loadConfig();
  } catch (e) {
    const msg = e instanceof ConfigError ? e.message : String(e);
    process.stderr.write(`[vexo-mcp] configuration error: ${msg}\n`);
    process.exit(1);
    return;
  }

  const client = new VexoClient(cfg);
  const server = new McpServer({ name: "vexo", version: "0.1.0" });
  registerTools(server, client, cfg);

  // Warm auth so credential problems surface in logs at startup (non-fatal:
  // tools will retry and return structured errors if this fails).
  client.ensureAuth().catch((e) => {
    process.stderr.write(`[vexo-mcp] startup auth warning: ${e instanceof Error ? e.message : String(e)}\n`);
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write("[vexo-mcp] serving over stdio\n");
}

main().catch((e) => {
  process.stderr.write(`[vexo-mcp] fatal: ${e instanceof Error ? e.stack ?? e.message : String(e)}\n`);
  process.exit(1);
});
