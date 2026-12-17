export const enforcePayments = process.env.ENFORCE_PAYMENTS === "true";
// When set, sessions and logins are stored here so they survive restarts.
export const dataDir = process.env.DATA_DIR || undefined;
