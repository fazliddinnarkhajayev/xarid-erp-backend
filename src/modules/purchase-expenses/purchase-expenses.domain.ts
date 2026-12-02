import { D } from '../../common/utils/money';

/** Xarid xarajati bo‘yicha to‘langan: postlangan PURCHASE_EXPENSE kassa chiqimlari yig‘indisi. */
export const EXPENSE_PAID_SUBQUERY = `(select purchase_expense_id, sum(amount) as paid from cash_transactions
  where operation = 'PURCHASE_EXPENSE' and status = 'POSTED' group by purchase_expense_id)`;

/** Xarid bo‘yicha to‘lanmagan qoldig‘i bor faol xarajatlar soni (`p` — purchases aliasi). */
export const OPEN_EXPENSES_SQL = `(select count(*)::int from purchase_expenses e
  left join ${EXPENSE_PAID_SUBQUERY} x on x.purchase_expense_id = e.id
  where e.purchase_id = p.id and e.status = 'ACTIVE' and e.amount - coalesce(x.paid, 0) > 0)`;

export type ExpensePayStatus = 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
export function expensePayStatus(amount: unknown, paid: unknown): ExpensePayStatus {
  if (D(paid as string).lte(0)) return 'UNPAID';
  if (D(paid as string).gte(amount as string)) return 'PAID';
  return 'PARTIALLY_PAID';
}
