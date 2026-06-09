# Vexo MCP — Claude Connectors Directory Submission Packet

> ⚠️ **Do NOT put real credentials in this file.** It is committed to a public
> repo. The reviewer test-account details (§8) go **directly into the submission
> form**, not here. Keep the `«FILL IN»` placeholders below as-is.

Submit at: **https://clau.de/desktop-extention-submission** (sign in to Claude first).

---

## 1. Server basics
| Field | Value |
|---|---|
| **Name** | `vexo-mcp` |
| **Display name** | Vexo (Unofficial — Community) |
| **Version** | 0.1.1 |
| **Author** | kishanssg |
| **Author URL** | https://github.com/kishanssg |
| **License** | MIT |
| **Distribution** | Desktop Extension (`.mcpb`) — Node server, `node >=18` |
| **Suggested category** | Analytics / Developer Tools |
| **Keywords** | vexo, analytics, mobile, react-native, events, unofficial |

## 2. Links
| Field | URL |
|---|---|
| **Homepage** | https://github.com/kishanssg/vexo-mcp |
| **Documentation** | https://github.com/kishanssg/vexo-mcp#readme |
| **Support** | https://github.com/kishanssg/vexo-mcp/issues |
| **Privacy policy** | https://github.com/kishanssg/vexo-mcp/blob/master/PRIVACY.md |
| **Source repo** | https://github.com/kishanssg/vexo-mcp |
| **Release / `.mcpb` bundle** | https://github.com/kishanssg/vexo-mcp/releases/tag/v0.1.1 |
| **npm package** | https://www.npmjs.com/package/@kishanssg/vexo-mcp |
| **Icon** | `icon.png` (bundled in the `.mcpb`; raw: https://github.com/kishanssg/vexo-mcp/blob/master/icon.png) |

## 3. Descriptions

**Short description (one line / detail-card):**
> Query your Vexo mobile analytics from Claude: event vocabulary, aggregated counts, per-day timelines, sessions, and raw events. Unofficial / community project — not affiliated with or endorsed by Vexo.

**Long description:**
> An unofficial Model Context Protocol server for the Vexo analytics Export API. Authenticate with your own Vexo email/password (stored securely in your OS keychain) and ask Claude questions about any Vexo app you have access to. Because Vexo's Export API is an event firehose with a 5-requests/minute limit, this connector exposes purpose-built aggregation tools and keeps date windows tight rather than acting as a bulk exporter.

**Affiliation disclaimer (include prominently — the name uses "Unofficial"):**
> This is an independent, open-source community project. It is **not affiliated with, sponsored by, or endorsed by Vexo.** "Vexo" is referenced only to describe interoperability with the Vexo Export API.

## 4. Connection & configuration
- **Server type:** Node (`build/index.js`), launched via `node ${__dirname}/build/index.js`.
- **Transport:** stdio (local desktop extension).
- **User-supplied configuration** (collected by the client; password stored in OS keychain):

| Key | Title | Required | Default | Notes |
|---|---|---|---|---|
| `app_id` | Vexo App ID | ✅ | — | UUID from Settings → App Settings → General Information |
| `email` | Vexo Email | ✅ | — | Login email; used to obtain an export token |
| `password` | Vexo Password | ✅ (sensitive) | — | Keychain-stored; never bundled or logged |
| `group_key` | Default group key | ❌ | `""` | Metadata key for grouping, e.g. a per-entity id |
| `api_base` | API base URL | ❌ | `https://api.vexo.co` | Override only if needed |
| `default_lookback_days` | Default lookback days | ❌ | `30` | Window for date-less tools; keep modest (5 req/min limit) |

## 5. Authentication / OAuth
> **Does the service support OAuth?** No. Vexo's Export API does not offer OAuth. Authentication is via the user's own Vexo email + password, which the user supplies in their MCP client's configuration. In Claude Desktop the password is marked `sensitive` and stored in the OS keychain. Credentials are used solely to obtain a short-lived Vexo export token and call the Vexo API directly from the user's machine. The author collects nothing.

## 6. Data handling & compliance
- **Author data collection:** None. No backend, no telemetry, no analytics.
- **Network egress:** Only from the user's machine directly to the configured Vexo API endpoint (default `https://api.vexo.co`).
- **Retention:** No persistent storage. Credentials live only in the client's keychain/config; event data is transient in memory during a tool call.
- **Third parties:** Vexo (governed by Vexo's own policy/terms) and the user's MCP client (e.g. Claude Desktop).
- **Privacy policy URL:** https://github.com/kishanssg/vexo-mcp/blob/master/PRIVACY.md
- **Secrets:** Nothing hardcoded or bundled; the `.mcpb` and npm package ship only compiled JS, manifest, icon, README, LICENSE (verified — no `.env`, no credentials).

## 7. Tools (all read-only)
All six tools are annotated `readOnlyHint: true` (and `openWorldHint: true` — they query a live external API). None write or mutate any data.

| Tool | Title | Read-only | Description |
|---|---|---|---|
| `vexo_get_event_names` | List event names | ✅ | Top 50 event names by frequency in a date window (schema discovery). |
| `vexo_count_events` | Count events | ✅ | Aggregate event counts over a range, optionally grouped by a dimension, with cohort and event-name filters. |
| `vexo_event_timeline` | Event timeline (per day) | ✅ | Per-day counts of specific events, optionally grouped, to detect cutover dates. |
| `vexo_get_sessions` | List recent sessions | ✅ | Recent session summaries (duration, screen/event counts, last screen) grouped by an entity. |
| `vexo_get_recent_events` | Recent raw events | ✅ | The most recent raw events for one entity (forensic stream with metadata). |
| `vexo_overview` | Activity overview | ✅ | Totals and top breakdowns (event type, route, OS, device, country, app version) for a window. |

## 8. Test account for reviewers — ⚠️ ACTION REQUIRED (enter in the FORM, not this file)
Reviewers need working credentials to exercise every tool end-to-end. **Do NOT use a production/work Vexo login.** Provide a throwaway or limited Vexo account, ideally one with some events in a known date range so the tools return non-empty results.

```
Vexo App ID:   «FILL IN — test app UUID»
Vexo Email:    «FILL IN — non-production test login»
Vexo Password: «FILL IN — test account password»
Suggested test window: «FILL IN — e.g. 2026-05-01 to 2026-05-07 (a range with known events)»
group_key (optional): «FILL IN or leave blank — a metadata key present in the test app's events, if any»
```

**Suggested reviewer steps:**
1. `vexo_overview` for the test window → confirms totals/breakdowns.
2. `vexo_get_event_names` for the same window → event vocabulary.
3. `vexo_count_events` (optionally with `group_by`) → aggregated counts.
4. `vexo_event_timeline` with one event name → per-day series.
5. `vexo_get_sessions` → recent session summaries.
6. `vexo_get_recent_events` with a `filters` selector → raw event stream.

## 9. Policy acknowledgements (checkboxes on the form)
- ☑ Directory terms / developer policy — acknowledge.
- ☑ Privacy policy provided — `PRIVACY.md` (URL above).
- ☑ Tool annotations present — all tools declare `readOnlyHint`/`title`; none are destructive.
- ☑ Not impersonating a first-party service — name is explicitly "Unofficial — Community" with disclaimer.

---

### Before submitting — checklist
1. **Release v0.1.1 first** so the listed bundle has the annotations + privacy + clean-source fixes.
2. **Fill the `«FILL IN»` test-account block** (§8) directly in the form — the one true gating item.
3. Sign in to Claude before opening the submission form.
