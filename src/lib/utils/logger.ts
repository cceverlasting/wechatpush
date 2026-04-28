export const logger = {
  error(event: string, payload: Record<string, unknown>) {
    console.error(JSON.stringify({ event, level: "error", ...payload }));
  },
  info(event: string, payload: Record<string, unknown>) {
    console.info(JSON.stringify({ event, level: "info", ...payload }));
  },
  warn(event: string, payload: Record<string, unknown>) {
    console.warn(JSON.stringify({ event, level: "warn", ...payload }));
  },
};
