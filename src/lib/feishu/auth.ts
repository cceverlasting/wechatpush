import { getEnv } from "@/lib/config/env";
import type { AppEnv } from "@/lib/config/env";

type TenantTokenCache = {
  expiresAt: number;
  token: string;
} | null;

let tenantTokenCache: TenantTokenCache = null;

export async function getTenantAccessToken(envOverride?: AppEnv) {
  if (tenantTokenCache && tenantTokenCache.expiresAt > Date.now() + 60_000) {
    return tenantTokenCache.token;
  }

  const env = envOverride ?? getEnv();
  const response = await fetch("https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal", {
    body: JSON.stringify({
      app_id: env.FEISHU_APP_ID,
      app_secret: env.FEISHU_APP_SECRET,
    }),
    headers: {
      "content-type": "application/json; charset=utf-8",
    },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(`tenant_token_http_${response.status}`);
  }

  const data = (await response.json()) as {
    code: number;
    expire?: number;
    msg?: string;
    tenant_access_token?: string;
  };

  if (data.code !== 0 || !data.tenant_access_token) {
    throw new Error(data.msg ?? "tenant_token_failed");
  }

  tenantTokenCache = {
    expiresAt: Date.now() + (data.expire ?? 7200) * 1000,
    token: data.tenant_access_token,
  };

  return tenantTokenCache.token;
}
