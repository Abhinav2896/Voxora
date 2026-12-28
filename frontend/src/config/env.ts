export const config = {
  mocks: process.env.NEXT_PUBLIC_USE_MOCKS !== "false",
  api: process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000",
  callTimeout: Number(process.env.NEXT_PUBLIC_CALL_TIMEOUT_MS) || 60_000,
  ws: process.env.NEXT_PUBLIC_WS_BASE_URL || "ws://localhost:8000",
};
