import Decimal from 'decimal.js';
import { invalid } from '../../common/errors/business.exception';
import { D } from '../../common/utils/money';

export type PayStatus = 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';

export function payStatusOf(total: Decimal.Value, paid: Decimal.Value): PayStatus {
  if (D(paid).lte(0)) return 'UNPAID';
  if (D(paid).gte(total)) return 'PAID';
  return 'PARTIALLY_PAID';
}

const qtyFmt = (v: Decimal.Value) => D(v).toDecimalPlaces(3).toString().replace('.', ',');

/** Buyurtmadan ortiq xarid taqiqlanadi: har bir qatorda kiritilgan miqdor ≤ qolgan (POSTED bo‘yicha) miqdor. */
export function assertWithinRemaining(
  lines: { orderLineId: string; qty: Decimal.Value }[],
  stats: { id: string; name: string; unit: string; remaining: Decimal.Value }[],
) {
  for (const l of lines) {
    const st = stats.find((s) => s.id === l.orderLineId);
    if (!st) throw invalid('VALIDATION', 'Qator buyurtmaga tegishli emas.', 'lines');
    if (D(l.qty).gt(st.remaining)) {
      throw invalid(
        'QTY_EXCEEDS_REMAINING',
        `${st.name}: qolgan miqdor ${qtyFmt(st.remaining)} ${st.unit}, kiritilgan ${qtyFmt(l.qty)}. Buyurtmadan ortiq xarid taqiqlanadi.`,
        'lines',
      );
    }
  }
}

export const PAID_SUBQUERY = `(select purchase_id, sum(amount) as paid from payment_allocations where reversed_at is null group by purchase_id)`;
export const PAY_STATUS_SQL = `case when p.status <> 'POSTED' then null
  when coalesce(a.paid, 0) <= 0 then 'UNPAID'
  when coalesce(a.paid, 0) >= p.total then 'PAID'
  else 'PARTIALLY_PAID' end`;
export const OUTSTANDING_SQL = `case when p.status = 'POSTED' then p.total - coalesce(a.paid, 0) else 0 end`;
