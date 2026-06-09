# Privacy Policy — Vexo MCP (Unofficial)

_Last updated: 2026-06-09_

This Model Context Protocol server is an unofficial, open-source tool. It is not
affiliated with or endorsed by Vexo.

## What data it handles

- **Your Vexo credentials** (app ID, email, password) — supplied by you via your
  MCP client's configuration. In Claude Desktop these are stored in your
  operating system's secure keychain. They are used only to obtain a Vexo
  authentication token and to call the Vexo Export API on your behalf.
- **Event data** returned by the Vexo Export API — passed back to your MCP
  client (e.g. Claude) to answer your questions.

## What the author collects

**Nothing.** This software has no backend, no telemetry, and no analytics. It
does not transmit your credentials, your event data, or any usage information to
the author or any third party. All network requests go directly from the machine
running the server to the Vexo API endpoint you configure (default
`https://api.vexo.co`).

## Data retention

The server keeps no persistent storage. Credentials live only in your client's
configuration/keychain; event data exists only transiently in memory while a
tool call is being answered.

## Third parties

- **Vexo** — your credentials and queries are sent to Vexo's API. Vexo's own
  handling of that data is governed by Vexo's privacy policy and terms.
- **Your MCP client** (e.g. Claude Desktop) — results are returned to it and are
  subject to that client's privacy policy.

## Contact

Questions or issues: https://github.com/kishanssg/vexo-mcp/issues
