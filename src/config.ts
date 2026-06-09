/**
 * Configuration for the Vexo MCP server.
 *
 * Everything is read from environment variables, which Claude Desktop injects
 * from the manifest's `user_config` block (or which you set manually when
 * running via npx/node). NOTHING is hardcoded and no secrets are bundled.
 *
 * Authentication: Vexo's Export API supports ONLY email/password, which is
 * exchanged for a short-lived token (POST /users/implicit/login). Vexo does
 * not issue export API keys, so there is no key-auth mode. (The SDK ingestion
 * key used inside an app is unrelated and does not work here.)
 */

export interface VexoConfig {
  apiBase: string;
  appId: string;
  email: string;
  password: string;
  /**
   * Metadata key used as the default "entity" dimension for grouping/filtering
   * (e.g. an app might use "worker_id"). Optional; tools also accept an explicit
   * group_by / filters argument that overrides this.
   */
  groupKey: string;
  defaultLookbackDays: number;
}

export class ConfigError extends Error {}

function clean(v: string | undefined): string | undefined {
  if (v === undefined) return undefined;
  const t = v.trim();
  return t === "" ? undefined : t;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): VexoConfig {
  const apiBase = clean(env.VEXO_API_BASE) ?? "https://api.vexo.co";
  const appId = clean(env.VEXO_APP_ID);
  const email = clean(env.VEXO_USER);
  const password = clean(env.VEXO_PASSWORD);
  const groupKey = clean(env.VEXO_GROUP_KEY) ?? "";

  let defaultLookbackDays = 30;
  const lb = clean(env.VEXO_DEFAULT_LOOKBACK_DAYS);
  if (lb !== undefined) {
    const n = Number(lb);
    if (Number.isFinite(n) && n > 0) defaultLookbackDays = Math.floor(n);
  }

  if (!appId) {
    throw new ConfigError(
      "VEXO_APP_ID is required (your Vexo project/app id)."
    );
  }
  if (!email || !password) {
    throw new ConfigError(
      "Vexo credentials required: set both VEXO_USER (email) and VEXO_PASSWORD."
    );
  }

  return { apiBase, appId, email, password, groupKey, defaultLookbackDays };
}
