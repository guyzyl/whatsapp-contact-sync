import { Deferred } from "./deferred";

export const enforcePayments: Deferred<boolean> = new Deferred();

export function setEnforcePayments(value: boolean): void {
  enforcePayments.resolve(value);
}

export const syncHistory: Deferred<boolean> = new Deferred();

export function setSyncHistory(value: boolean): void {
  syncHistory.resolve(value);
}
