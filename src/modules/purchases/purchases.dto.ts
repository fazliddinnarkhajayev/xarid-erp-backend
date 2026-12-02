import { z } from 'zod';
import { isoDate, listQuery, optStr } from '../../common/utils/list';
import { currencyCode } from '../../common/utils/money';

const nonNeg = (msg: string) => z.coerce.number({ message: msg }).min(0, msg);

/**
 * Xarid ikki xil bo‘ladi:
 *  - buyurtma asosida: `orderId` + qatorlarda `orderLineId` (kompaniya/ta’minotchi/valyuta buyurtmadan olinadi);
 *  - buyurtmasiz: `companyId`, `supplierId`, `currency` + qatorlarda `productId` va `price`.
 */
export const purchaseSchema = z
  .object({
    orderId: z.string().uuid().nullish(),
    companyId: z.string().uuid().nullish(),
    supplierId: z.string().uuid().nullish(),
    currency: currencyCode.nullish(),
    warehouseId: z.string().uuid('Omborni tanlang.'),
    date: isoDate,
    transportNo: z.string().trim().max(64).default(''),
    overallDiscount: nonNeg('Qo‘shimcha chegirma manfiy bo‘lmasin.').default(0),
    comment: z.string().trim().max(2000).default(''),
    lines: z
      .array(
        z.object({
          orderLineId: z.string().uuid().nullish(),
          productId: z.string().uuid().nullish(),
          qty: nonNeg('Miqdor manfiy bo‘lmasin.'),
          price: nonNeg('Narx manfiy bo‘lmasin.').optional(),
          discount: nonNeg('Chegirma manfiy bo‘lmasin.').default(0),
        }),
      )
      .min(1, 'Kamida bitta qator kerak.'),
  })
  .superRefine((v, ctx) => {
    if (v.orderId) {
      v.lines.forEach((l, i) => {
        if (!l.orderLineId) ctx.addIssue({ code: 'custom', message: 'Buyurtma qatori ko‘rsatilmagan.', path: ['lines', i, 'orderLineId'] });
      });
      return;
    }
    if (!v.companyId) ctx.addIssue({ code: 'custom', message: 'Kompaniyani tanlang.', path: ['companyId'] });
    if (!v.supplierId) ctx.addIssue({ code: 'custom', message: 'Ta’minotchini tanlang.', path: ['supplierId'] });
    if (!v.currency) ctx.addIssue({ code: 'custom', message: 'Valyutani tanlang.', path: ['currency'] });
    v.lines.forEach((l, i) => {
      if (!l.productId) ctx.addIssue({ code: 'custom', message: 'Mahsulotni tanlang.', path: ['lines', i, 'productId'] });
      if (l.price === undefined) ctx.addIssue({ code: 'custom', message: 'Narxni kiriting.', path: ['lines', i, 'price'] });
    });
  });
export type PurchaseDto = z.infer<typeof purchaseSchema>;

export const purchaseListQuery = listQuery.extend({
  supplierId: optStr,
  orderId: optStr,
  /** with = buyurtma asosida, without = buyurtmasiz */
  source: z.enum(['with', 'without']).optional(),
  currency: optStr,
  status: z.enum(['DRAFT', 'POSTED', 'CANCELLED']).optional(),
  pay: z.enum(['UNPAID', 'PARTIALLY_PAID', 'PAID']).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});
export type PurchaseListQuery = z.infer<typeof purchaseListQuery>;
