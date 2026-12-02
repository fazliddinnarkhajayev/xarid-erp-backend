import { invalid } from '../../common/errors/business.exception';
import { D, docTotals, lineTotal, LineInput } from '../../common/utils/money';

export type Fulfillment = 'NOT_PURCHASED' | 'PARTIALLY_PURCHASED' | 'FULLY_PURCHASED';

/** Qator chegirmasi qator summasidan, umumiy chegirma subtotal’dan oshmasligi kerak. Hisoblangan summalarni qaytaradi. */
export function validateDocLines(lines: LineInput[], overallDiscount: number, dp: number) {
  lines.forEach((l, i) => {
    if (D(l.discount ?? 0).gt(lineTotal({ ...l, discount: 0 }, dp).gross)) {
      throw invalid('DISCOUNT_EXCEEDS_LINE', `${i + 1}-qator: chegirma qator summasidan oshmasin.`, `lines.${i}.discount`);
    }
  });
  const totals = docTotals(lines, overallDiscount, dp);
  if (totals.overall.gt(totals.subtotal)) throw invalid('DISCOUNT_EXCEEDS_SUBTOTAL', 'Qo‘shimcha chegirma qatorlar chegirmasidan keyingi summadan oshmasin.', 'overallDiscount');
  return totals;
}

/** Qator bo‘yicha xarid qilingan (POSTED) miqdorlardan buyurtmaning xarid holati. */
export function fulfillmentOf(lines: { qty: number | string; purchased: number | string }[]): Fulfillment {
  if (lines.every((l) => D(l.purchased).lte(0))) return 'NOT_PURCHASED';
  if (lines.every((l) => D(l.purchased).gte(l.qty))) return 'FULLY_PURCHASED';
  return 'PARTIALLY_PURCHASED';
}

/**
 * Har bir buyurtma uchun xarid holati, to‘liq yopilgan qatorlar soni va o‘rtacha progress (0..1).
 * Faqat POSTED xaridlar hisobga olinadi.
 */
export const FULFILLMENT_CTE = `
  select l.order_id,
    case when bool_and(coalesce(pq.qty, 0) <= 0) then 'NOT_PURCHASED'
         when bool_and(coalesce(pq.qty, 0) >= l.qty) then 'FULLY_PURCHASED'
         else 'PARTIALLY_PURCHASED' end as fulfillment,
    count(*)::int as line_count,
    (count(*) filter (where coalesce(pq.qty, 0) >= l.qty))::int as done_count,
    avg(least(1, coalesce(pq.qty, 0) / l.qty))::float as progress
  from purchase_order_lines l
  left join (
    select pl.order_line_id, sum(pl.qty) as qty
    from purchase_lines pl join purchases p on p.id = pl.purchase_id and p.status = 'POSTED'
    group by pl.order_line_id
  ) pq on pq.order_line_id = l.id
  group by l.order_id`;
