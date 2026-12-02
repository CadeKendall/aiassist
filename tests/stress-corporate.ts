/** Awkward but legal inputs for the forms in shared/packs/corporate.ts. */
const name = 'A rather long descriptive name here ok';

export const CORPORATE_STRESS: Record<string, unknown> = {
  corporate_dcf_long: { type: 'dcf_valuation', flows: [-50, -20, 10, 40, 90, 150, 220, 300, 400, 500], wacc: 12, exit_multiple: 12, net_debt: -2e9, shares: 1e9 },
  corporate_dcf_tiny: { type: 'dcf_valuation', flows: [0.01], wacc: 0.1, growth: 0, net_debt: 0.005 },
  corporate_dcf_huge: { type: 'dcf_valuation', flows: [9e10, 9.5e10, 1e11], wacc: 5, growth: 4.5, net_debt: 1e11, shares: 1e11 },
  corporate_wacc_no_debt: { type: 'wacc', equity: 1e11, debt: 0, cost_equity: 0, cost_debt: 0, tax_rate: 0 },
  corporate_wacc_mostly_debt: { type: 'wacc', equity: 1, debt: 99999, cost_equity: 100, cost_debt: 100, tax_rate: 100 },
  corporate_income_loss: { type: 'income_statement', revenue: 1e11, cogs: 9e10, opex: 3e10, da: 2e9, interest: 5e9, tax_rate: 40 },
  corporate_income_plain: { type: 'income_statement', revenue: 0.5, cogs: 0, opex: 0 },
  corporate_cash_flow_many: { type: 'cash_flow_statement', net_income: -250, adjustments: [{ text: name, amount: 400 }, { text: 'Receivables', amount: -300 }, { text: 'Inventory build', amount: -120 }], investing: -900, financing: 1500, begin_cash: 50 },
  corporate_cash_flow_zero: { type: 'cash_flow_statement', net_income: 0, investing: 0, financing: 0 },
  corporate_ratios_all: { type: 'financial_ratios', current_assets: 1e9, current_liabilities: 4e9, inventory: 5e8, receivables: 2e8, total_debt: 9e9, equity: 1e8, total_assets: 1e10, revenue: 8e9, cogs: 7e9, net_income: -3e8, ebit: -1e8, interest: 5e8 },
  corporate_ratios_two: { type: 'financial_ratios', revenue: 100, net_income: 12 },
  corporate_dupont_loss: { type: 'dupont', net_income: -4.5e9, revenue: 9e10, assets: 1e11, equity: 0.5 },
  corporate_capital_zero_tax: { type: 'capital_structure', unlevered_cost: 40, debt_cost: 0, tax_rate: 0, distress: 0 },
  corporate_capital_high: { type: 'capital_structure', unlevered_cost: 12, debt_cost: 4, tax_rate: 60, distress: 1 },
  corporate_cap_table_five: { type: 'cap_table', rounds: [name, 'B', 'C', 'D', 'E'].map((text, i) => ({ text, investment: 1e6 * 4 ** i, pre_money: 3e6 * 4 ** i, pool: i % 2 ? 0 : 7 })), initial_pool: 15 },
  corporate_cap_table_one: { type: 'cap_table', rounds: [{ text: 'Seed', investment: 1, pre_money: 1e11 }] },
  corporate_ccc_negative: { type: 'cash_conversion_cycle', dio: 5, dso: 2, dpo: 90 },
  corporate_ccc_long: { type: 'cash_conversion_cycle', dio: 400, dso: 300, dpo: 0 },
  corporate_ccc_zero: { type: 'cash_conversion_cycle', dio: 0, dso: 0, dpo: 30 },
  corporate_depreciation_long: { type: 'depreciation', cost: 1e11, salvage: 0, life: 40 },
  corporate_depreciation_short: { type: 'depreciation', cost: 100, salvage: 99, life: 2, methods: ['double_declining', 'straight_line'] },
};
