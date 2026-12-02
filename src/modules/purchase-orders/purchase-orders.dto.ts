import { z } from 'zod';
import { isoDate, listQuery, optStr } from '../../common/utils/list';
import { currencyCode } from '../../common/utils/money';

const money = (msg: string) => z.coerce.number({ message: msg }).min(0, msg);

export const orderLineSchema = z.object({
  id: z.string().uuid().optional(),
  productId: z.string().uuid('Mahsulotni tanlang.'),
  qty: z.coerce.number({ message: 'Miqdorni kiriting.' }).positive('Miqdor 0 dan katta bo‘lsin.'),
  price: money('Narx manfiy bo‘lmasin.'),
  discount: money('Chegirma manfiy bo‘lmasin.').default(0),
});

export const orderSchema = z
  .object({
    companyId: z.string().uuid('Kompaniyani tanlang.'),
    supplierId: z.string().uuid('Ta’minotchini tanlang.'),
    currency: currencyCode,
    date: isoDate,
    expectedDate: isoDate.nullable().optional(),
    overallDiscount: money('Qo‘shimcha chegirma manfiy bo‘lmasin.').default(0),
    comment: z.string().trim().max(2000).default(''),
    lines: z.array(orderLineSchema).min(1, 'Kamida bitta mahsulot qatori kerak.'),
  })
  .refine((o) => !o.expectedDate || o.expectedDate >= o.date, { message: 'Yetkazish sanasi buyurtma sanasidan oldin bo‘lmasin.', path: ['expectedDate'] });
export type OrderDto = z.infer<typeof orderSchema>;

/** Postlangan xaridi bor buyurtmada faqat shu maydonlar o‘zgaradi. */
export const orderInfoSchema = z.object({
  expectedDate: isoDate.nullable().optional(),
  comment: z.string().trim().max(2000).default(''),
});
export type OrderInfoDto = z.infer<typeof orderInfoSchema>;

export const reasonSchema = z.object({ reason: z.string().trim().min(3, 'Sababni yozing (kamida 3 belgi).') });

export const orderListQuery = listQuery.extend({
  supplierId: optStr,
  currency: optStr,
  status: z.enum(['DRAFT', 'CONFIRMED', 'CANCELLED']).optional(),
  fulfillment: z.enum(['NOT_PURCHASED', 'PARTIALLY_PURCHASED', 'FULLY_PURCHASED']).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});
export type OrderListQuery = z.infer<typeof orderListQuery>;
