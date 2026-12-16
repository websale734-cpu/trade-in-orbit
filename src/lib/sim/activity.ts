/**
 * Account activity on the SIMULATED trading account: what each kind of
 * administrative entry is called on the customer's Account & Statements page
 * and on statements. Every kind is simulated money; none is a real deposit or
 * withdrawal, and none is a trading result.
 */
export const ACTIVITY_KINDS = {
  credit: "Credit",
  debit: "Debit",
  funding: "Funding (simulated)",
  withdrawal: "Withdrawal (simulated)",
  adjustment: "Adjustment",
  correction: "Correction",
  trade_correction: "Trade correction",
} as const;

export type ActivityKind = keyof typeof ACTIVITY_KINDS;

/** Kinds an administrator can add from Admin -> Account management. */
export const ADDABLE_KINDS = ["credit", "debit", "funding", "withdrawal", "adjustment"] as const;
export type AddableKind = (typeof ADDABLE_KINDS)[number];

/** Account figures an administrator can set (each is reached through a balance credit or debit). */
export const EDITABLE_FIGURES = {
  balance: "Account balance",
  equity: "Account equity",
  available: "Available funds",
  freeMargin: "Free margin",
} as const;
export type EditableFigure = keyof typeof EDITABLE_FIGURES;

export const FIGURE_MODES = { set: "Set to", increase: "Increase by", decrease: "Decrease by" } as const;
export type FigureMode = keyof typeof FIGURE_MODES;

/** Short reference shown to customers for a ledger entry. */
export const shortRef = (id: string) => id.slice(-8).toUpperCase();
