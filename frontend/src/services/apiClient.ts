import { config } from "../config/env";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const timeout = path.startsWith("calls/") ? config.callTimeout : 12_000;
  const key = method === "GET" ? undefined : crypto.randomUUID();
  // A transport retry reuses the same command identifier even if the first attempt committed.
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(`${config.api.replace(/\/$/, "")}/api/v1/${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(key ? { "Idempotency-Key": key } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
        cache: "no-store",
      });
    } catch (error) {
      if (!key || attempt > 0) throw error;
      continue;
    }
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}));
      throw new ApiError(
        typeof problem.detail === "string"
          ? problem.detail
          : `Service unavailable (${response.status}).`,
        response.status,
      );
    }
    return response.json() as Promise<T>;
  }
}
export const delay = (ms = 350) => new Promise<void>((resolve) => setTimeout(resolve, ms));
