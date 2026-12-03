import { z } from 'zod';
import { listQuery, optStr } from '../../common/utils/list';

export const supplierSchema = z.object({
  name: z.string().trim().min(2, 'Nomi kamida 2 belgi.'),
  countryCode: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Mamlakatni tanlang.').nullish().or(z.literal('')).transform((v) => v || null),
  contact: z.string().trim().default(''),
  phone: z.string().trim().default(''),
  email: z.union([z.literal(''), z.string().trim().email('Email noto‘g‘ri.')]).default(''),
  address: z.string().trim().default(''),
  comment: z.string().trim().default(''),
  active: z.boolean().default(true),
});
export type SupplierDto = z.infer<typeof supplierSchema>;

/** GOODS — tovar ta’minotchisi (buyurtma, xarid); SERVICE — xarid xarajati ta’minotchisi (logistika, bojxona va h.k.). */
export type SupplierKind = 'GOODS' | 'SERVICE';

export const supplierListQuery = listQuery.extend({
  country: optStr,
  active: z.enum(['1', '0']).optional(),
  bal: z.enum(['debt', 'adv']).optional(),
});
export type SupplierListQuery = z.infer<typeof supplierListQuery>;
