"use client";

export interface ApiResult<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  data: T & { error?: string; fieldErrors?: Record<string, string>; details?: { field?: string } };
}

/** Browser-side JSON call to the PingLoop API (same origin via the /api proxy; cookie auth). */
export async function apiJson<T = Record<string, unknown>>(path: string, method = "POST", body?: unknown): Promise<ApiResult<T>> {
  try {
    const res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: "Network error — check your connection and try again." } as ApiResult<T>["data"] };
  }
}

export async function signOut() {
  await apiJson("/api/auth/logout");
  window.location.replace("/login");
}
