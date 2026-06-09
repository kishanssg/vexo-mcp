# Vexo MCP — Claude Connectors Directory submission packet

Connector type: **Desktop extension (MCPB)**
Submission form: https://clau.de/desktop-extention-submission
(Run the pre-submission checklist first: https://claude.com/docs/connectors/building/review-criteria)

---

## ⚠️ Must fix BEFORE submitting (currently would be rejected)

- [ ] **Tool annotations** — add a human-readable `title` and `readOnlyHint: true`
      to all 6 tools in `src/tools.ts`, rebuild, and release `v0.1.1`. (Required:
      "All tools must include a title and the applicable readOnlyHint or destructiveHint.")
- [ ] **Privacy policy wiring** — (a) add a section literally titled
      "Privacy Policy" to `README.md`, and (b) add a `privacy_policies` array to
      `manifest.json` (manifest_version is already 0.2) pointing at an HTTPS URL,
      e.g. `https://github.com/kishanssg/vexo-mcp/blob/master/PRIVACY.md`.
      (Missing/incomplete privacy policy = immediate rejection.)
- [ ] **Re-release** the `.mcpb` (tag `v0.1.1`) so the listed bundle includes the
      annotations + privacy fields.

## ⚠️ Likely review question

- **Authentication = email/password, not OAuth 2.0.** Vexo's Export API offers no
  OAuth. Be ready to explain this in the "connection requirements" / notes field:
  credentials are user-supplied, stored only in the OS keychain, used solely to
  obtain Vexo's login token, never collected by the author.

---

## Server basics

- **Server name:** Vexo (Unofficial — Community)
- **Package / id:** `@kishanssg/vexo-mcp` (vexo-mcp)
- **Tagline:** Query your Vexo mobile-analytics events from Claude.
- **Category:** Analytics / Developer Tools
- **GA date:** «YYYY-MM-DD» (e.g. the day you submit)

### Detail card description (you write this; Anthropic does not edit it)

> An unofficial, community-built connector for the Vexo (vexo.co) mobile-analytics
> Export API. Authenticate with your own Vexo account to ask Claude about any app
> you have access to: discover the event vocabulary in a date range, compare event
> counts across a cohort, chart per-day timelines to spot when behavior changed,
> summarize recent sessions, and pull a single entity's raw event stream. Built for
> targeted investigation rather than bulk export, with built-in handling for Vexo's
> 5-requests-per-minute rate limit. Not affiliated with or endorsed by Vexo.

### Use cases

- Compare an event (e.g. a feed view) across a cohort of users/devices to find outliers.
- Detect a "cutover" date — the day a group stopped firing a given event.
- Tell a bailed-out session (short, few screens) from an event-poor one.
- Forensically read one entity's most recent raw events with full metadata.
- Get a quick traffic overview (top events, routes, OS, devices, countries, versions).

## Connection details

- **Transport:** stdio (local desktop extension; runs on the user's machine)
- **Auth type:** Email + password (user-supplied) exchanged for a short-lived Vexo
  token. Vexo does not offer OAuth or export API keys. Password is stored in the OS
  keychain via the manifest's `sensitive` user_config field.
- **Capabilities:** Read-only (no writes to Vexo).
- **Connection requirements:** A Vexo account with Export API access, plus the
  target Vexo **App ID** (UUID). Configured in Claude Desktop's extension settings.
- **Allowed link URIs:** none (the connector does not open external links).

## Data & compliance

- **Data collected by the author:** none. No backend, telemetry, or analytics.
- **Data flow:** credentials + queries go directly from the user's machine to the
  Vexo API the user configures (default `https://api.vexo.co`); results return to
  the user's Claude client. Nothing is transmitted to the author or any third party.
- **Retention:** none persisted; credentials live only in the OS keychain, event
  data only transiently in memory while answering a tool call.
- **Health data:** no.
- **Third parties:** Vexo (the user's own account) and the user's Claude client.

## Tools (all read-only)

| Tool name | Human-readable title | readOnlyHint |
| --- | --- | --- |
| `vexo_get_event_names` | List event names | true |
| `vexo_count_events` | Count events | true |
| `vexo_event_timeline` | Event timeline (per day) | true |
| `vexo_get_sessions` | List recent sessions | true |
| `vexo_get_recent_events` | Recent raw events | true |
| `vexo_overview` | Activity overview | true |

Resources: none. Prompts: none.

## Documentation & support

- **Documentation (public):** https://github.com/kishanssg/vexo-mcp#readme
- **Privacy policy (HTTPS):** https://github.com/kishanssg/vexo-mcp/blob/master/PRIVACY.md
- **Support channel:** https://github.com/kishanssg/vexo-mcp/issues

## Test account (for the reviewer)

> Provide a throwaway Vexo account the reviewer can use end-to-end. Do NOT reuse a
> production/work login. Fill the placeholders below before submitting.

- **Vexo App ID:** «APP_UUID»
- **Vexo email:** «reviewer-test@example.com»
- **Vexo password:** «provided securely in the form»
- **A date range with data:** «YYYY-MM-DD» to «YYYY-MM-DD» (≤ 31 days, known to contain events)

Step-by-step for a reviewer unfamiliar with Vexo:

1. Install the extension from the `.mcpb` (GitHub Release v0.1.x) or run
   `npx -y @kishanssg/vexo-mcp` with the env vars below.
2. In the extension settings, enter the App ID, email, and password above. Leave
   "group key" as `«deviceId or a metadata key present in the test app»`.
3. Verify with this prompt:
   *"Using vexo, list the top event names from «START» to «END»."*
   Expected: a JSON result with `total_events`, `distinct_event_names`, and a
   sorted `event_names` list. (First call is slower — Vexo allows only 5 req/min.)
4. Optionally: *"Show the activity overview for «START» to «END»."* and
   *"Count events grouped by deviceId from «START» to «END»."*

Manual config equivalent (if running via npx):

```json
{
  "mcpServers": {
    "vexo": {
      "command": "npx",
      "args": ["-y", "@kishanssg/vexo-mcp"],
      "env": {
        "VEXO_APP_ID": "«APP_UUID»",
        "VEXO_USER": "«reviewer-test@example.com»",
        "VEXO_PASSWORD": "«password»"
      }
    }
  }
}
```

## Launch readiness

- **Surfaces tested:** Claude Desktop (local .mcpb install) «confirm done»; tools
  also verified over stdio via MCP Inspector and against a live Vexo app.
- **GA date:** «YYYY-MM-DD».

## Branding

- **Logo:** https://raw.githubusercontent.com/kishanssg/vexo-mcp/master/icon.png
  (256×256; 512×512 recommended — consider upscaling before submitting.)
- **Screenshots:** not required (this is a standard connector, not an MCP App with UI).

## Policy & requirements checklist (all must be acknowledged on the form)

- [ ] Complies with the Anthropic Software Directory Terms & Policy
- [ ] Accurate description and documentation; public docs by publish date
- [ ] Will maintain security/functionality and respond to security issues promptly
- [ ] Tool annotations present (title + readOnlyHint) — **after the fix above**
- [ ] Privacy policy in README + `privacy_policies` in manifest — **after the fix above**
- [ ] First-party API usage / no prohibited financial transactions / no AI media
      generation / prompt-injection safe / conversation-data handling disclosed
      (acknowledge each as presented on the form)
