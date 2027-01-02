/**
 * Savings fund figures (ADR-0019), derived on read from ledger rows. Pure: no I/O; amounts are
 * integer cents and dates are `YYYY-MM-DD` strings compared as strings.
 */
import { SPEND_SIGN, accountBalance, type LedgerRow } from "@kash/contract";

export interface Fund {
  categoryId: string;
  /** The account that pays for the category. */
  account: { id: string; openingBalanceCents: number; openingDate: string };
  /** Rows dated before this do not count toward set aside, spent or owed back. */
  startDate: string;
  monthlyTargetCents: number | null;
}

export interface FundRow extends LedgerRow {
  categoryId: string | null;
}

export interface FundFigures {
  /** Twelve times the monthly target; null without a target or for all time. */
  plannedCents: number | null;
  setAsideCents: number;
  spentCents: number;
  balanceCents: number;
  owedBackCents: number;
  availableCents: number;
}

/** Order within one date: what adds to owed back, then the refunds and moves that lower it. */
const SPEND = 0;
const REFUND = 1;
const MOVE_OUT = 2;

/** How a row changes what is owed back to the paying account, or null when it does not. */
function owedStep(fund: Fund, r: FundRow) {
  if (r.type === "transfer")
    return r.accountId === fund.account.id
      ? { date: r.date, rank: MOVE_OUT, cents: -r.amountCents }
      : null;
  // Paid from or refunded into the fund: the balance already carries it.
  if (r.categoryId !== fund.categoryId || r.accountId === fund.account.id)
    return null;
  const sign = SPEND_SIGN[r.type];
  if (sign === 0) return null;
  return {
    date: r.date,
    rank: sign > 0 ? SPEND : REFUND,
    cents: sign * r.amountCents,
  };
}

/** Running total in date order, never below zero. */
function owedBack(fund: Fund, rows: readonly FundRow[]): number {
  return rows
    .flatMap(r => owedStep(fund, r) ?? [])
    .sort((a, b) =>
      a.date === b.date ? a.rank - b.rank : a.date < b.date ? -1 : 1,
    )
    .reduce((owed, step) => Math.max(0, owed + step.cents), 0);
}

/**
 * The figures of one fund for a calendar year, or for all time when `year` is null. Set aside and
 * spent are the year's own; balance, owed back and available are as at its end. `rows` must hold
 * every row that touches the fund account or carries the category; others are ignored.
 */
export function fundFigures(
  fund: Fund,
  rows: readonly FundRow[],
  year: number | null,
): FundFigures {
  const { account, categoryId, startDate, monthlyTargetCents } = fund;
  const from = year === null ? null : `${year}-01-01`;
  const to = year === null ? null : `${year}-12-31`;
  const upToEnd = to === null ? rows : rows.filter(r => r.date <= to);
  const counted = upToEnd.filter(r => r.date >= startDate);
  const inPeriod = (date: string) => from === null || date >= from;

  let setAsideCents = 0;
  // What was already in the fund when it started.
  if (inPeriod(startDate) && (to === null || startDate <= to))
    setAsideCents = accountBalance(
      account,
      rows.filter(r => r.date < startDate),
    );
  let spentCents = 0;
  for (const r of counted) {
    if (!inPeriod(r.date)) continue;
    const moneyIn =
      (r.type === "income" && r.accountId === account.id) ||
      (r.type === "transfer" && r.toAccountId === account.id);
    if (moneyIn && r.date >= account.openingDate)
      setAsideCents += r.amountCents;
    if (r.categoryId === categoryId)
      spentCents += SPEND_SIGN[r.type] * r.amountCents;
  }

  const balanceCents = accountBalance(account, upToEnd);
  const owedBackCents = owedBack(fund, counted);
  return {
    plannedCents:
      year === null || monthlyTargetCents === null
        ? null
        : 12 * monthlyTargetCents,
    setAsideCents,
    spentCents,
    balanceCents,
    owedBackCents,
    availableCents: balanceCents - owedBackCents,
  };
}
