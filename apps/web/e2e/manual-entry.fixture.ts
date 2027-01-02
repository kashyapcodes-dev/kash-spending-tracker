/**
 * Inputs and hand-computed results for manual-entry.spec.ts. All fake. Every expected value is a
 * literal with its sum beside it: nothing here is computed, so no app code can agree with itself.
 */
export const fixture = {
  categories: [
    { name: "Salary", kind: "income" },
    { name: "Groceries", kind: "expense" },
    { name: "Rent", kind: "expense" },
  ],
  incomes: [
    {
      name: "Pay",
      amount: "3,000.00",
      category: "Salary",
      account: "Main",
      shown: "$3,000.00",
    },
    {
      name: "Side gig",
      amount: "200.00",
      category: "",
      account: "Main",
      shown: "$200.00",
    },
    {
      name: "Typo income",
      amount: "50.00",
      category: "",
      account: "Main",
      shown: "$50.00",
    },
  ],
  expenses: [
    {
      name: "Flat",
      amount: "1,200.00",
      category: "Rent",
      account: "Main",
      shown: "$1,200.00",
    },
    {
      name: "Market",
      amount: "80.00",
      category: "Groceries",
      account: "Main",
      shown: "$80.00",
    },
    {
      name: "Double entry",
      amount: "40.00",
      category: "Groceries",
      account: "Main",
      shown: "$40.00",
    },
    {
      name: "Book",
      amount: "15.00",
      category: "",
      account: "Savings",
      shown: "$15.00",
    },
  ],
  /** Both move money from Main to Savings. */
  transfers: [
    { name: "Put aside", amount: "500.00", shown: "$500.00" },
    { name: "Wrong way", amount: "70.00", shown: "$70.00" },
  ],
  edits: {
    sideGig: { name: "Side gig", amount: "250.00", shown: "$250.00" },
    market: { name: "Market", amount: "95.50", shown: "$95.50" },
    putAside: { name: "Put aside", amountCents: 60_000, shown: "$600.00" },
  },
  deletes: {
    income: "Typo income",
    expense: "Double entry",
    transfer: "Wrong way",
  },
  /**
   * `{date}` is replaced with the date the entry forms default to. The headers match no built-in
   * preset on purpose: "Date,Description,Amount" would be read as positive-is-expense, no income.
   */
  csv: "Posted,Memo,Value\n{date},Trader Joes,-25.25\n{date},Bus fare,-7.25\n{date},Interest,4.00\n",
  imported: {
    expenses: [
      { name: "Trader Joes", category: "Groceries", shown: "$25.25" },
      { name: "Bus fare", category: "", shown: "$7.25" },
    ],
    incomes: [{ name: "Interest", category: "", shown: "$4.00" }],
  },
  balances: {
    // Main 3,000 + 200 + 50 - 1,200 - 80 - 40 - 500 - 70 = 1,360.00
    // Savings 500 + 70 - 15 = 555.00
    entered: { main: "$1,360.00", savings: "$555.00" },
    // Main 1,360.00 + (250 - 200) - (95.50 - 80) = 1,394.50
    edited: { main: "$1,394.50", savings: "$555.00" },
    // Main 1,394.50 - 50 + 40 = 1,384.50
    deleted: { main: "$1,384.50", savings: "$555.00" },
    // Main 1,384.50 - (600 - 500) = 1,284.50; Savings 555 + 100 = 655.00
    transferEdited: { main: "$1,284.50", savings: "$655.00" },
    // Main 1,284.50 + 70 = 1,354.50; Savings 655 - 70 = 585.00; total 1,939.50
    transferDeleted: {
      main: "$1,354.50",
      savings: "$585.00",
      total: "$1,939.50",
    },
    // Savings 585 - 25.25 - 7.25 + 4 = 556.50; total 1,354.50 + 556.50 = 1,911.00
    imported: { main: "$1,354.50", savings: "$556.50", total: "$1,911.00" },
  },
  ledger: {
    /** Table cells row by row: category, count, total. */
    moneyIn: [
      ...["Salary", "1", "$3,000.00"],
      // Side gig 250 + Interest 4 = 254.00
      ...["Uncategorized", "2", "$254.00"],
      // 3,000 + 254 = 3,254.00
      ...["Total", "3", "$3,254.00"],
    ],
    moneyOut: [
      ...["Rent", "1", "$1,200.00"],
      // Market 95.50 + Trader Joes 25.25 = 120.75
      ...["Groceries", "2", "$120.75"],
      // Book 15 + Bus fare 7.25 = 22.25
      ...["Uncategorized", "2", "$22.25"],
      // 1,200 + 120.75 + 22.25 = 1,343.00
      ...["Total", "5", "$1,343.00"],
    ],
    // 3,254 - 1,343 = 1,911.00
    surplus: "$1,911.00",
    transfers: "1 transfer ($600.00)",
  },
  dashboard: {
    income: "$3,254.00",
    expenses: "$1,343.00",
    expenseCount: "5",
    net: "$1,911.00",
    /** Table cells row by row: category, total. */
    categoryTotals: [
      ...["Rent", "$1,200.00"],
      ...["Groceries", "$120.75"],
      ...["Uncategorized", "$22.25"],
    ],
  },
};
