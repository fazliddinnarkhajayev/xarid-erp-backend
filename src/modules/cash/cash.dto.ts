import { z } from 'zod';
import { isoDate, listQuery, optStr } from '../../common/utils/list';
import { currencyCode } from '../../common/utils/money';

export const OPERATIONS = {
  GENERAL_INCOME: { label: 'Umumiy kirim', direction: 'IN' },
  GENERAL_EXPENSE: { label: 'Umumiy chiqim', direction: 'OUT' },
  SUPPLIER_PAYMENT: { label: 'Ta’minotchiga to‘lov', direction: 'OUT' },
  /** Xarid xarajati (majburiyat) uchun to‘lov: kassadan chiqadi, ta’minotchi qarziga ta’sir qilmaydi. */
  PURCHASE_EXPENSE: { label: 'Xarid xarajati to‘lovi', direction: 'OUT' },
  /** Legacy: yangi yaratilmaydi, eski yozuvlar ledger bilan bog‘liq bo‘lgani uchun ko‘rsatiladi. */
  SUPPLIER_REFUND: { label: 'Ta’minotchidan qaytim', direction: 'IN' },
} as const;
export type Operation = keyof typeof OPERATIONS;
export const OPERATION_CODES = Object.keys(OPERATIONS) as [Operation, ...Operation[]];
/** Kassa bo‘limidan qo‘lda kiritiladigan turlar. */
export const GENERAL_OPS = ['GENERAL_INCOME', 'GENERAL_EXPENSE'] as const;
/** API orqali yaratiladigan turlar. Ta’minotchiga to‘lov faqat xaridga bog‘langan holda (avans yo‘q). */
const CREATABLE = [...GENERAL_OPS, 'SUPPLIER_PAYMENT', 'PURCHASE_EXPENSE'] as const;
export const isSupplierOp = (op: string) => op === 'SUPPLIER_PAYMENT' || op === 'SUPPLIER_REFUND';
export const isGeneralOp = (op: string) => (GENERAL_OPS as readonly string[]).includes(op);

export const cashSchema = z
  .object({
    accountId: z.string().uuid('Kassani tanlang.'),
    date: isoDate,
    operation: z.enum(CREATABLE, { message: 'Operatsiya turini tanlang.' }),
    amount: z.coerce.number({ message: 'Summani kiriting.' }).positive('Summa 0 dan katta bo‘lsin.'),
    /** Legacy: e’tiborga olinmaydi — ta’minotchi xariddan olinadi. */
    supplierId: z.string().uuid().nullable().optional(),
    /** Xarid uchun to‘lov (SUPPLIER_PAYMENT): majburiy; ta’minotchi va modda xariddan olinadi, postlanganda xaridga taqsimlanadi. */
    purchaseId: z.string().uuid('Xaridni tanlang.').nullish(),
    /** To‘lanadigan xarid xarajati: PURCHASE_EXPENSE da majburiy (xarid, tur va valyuta shundan olinadi). */
    purchaseExpenseId: z.string().uuid('Xarid xarajatini tanlang.').nullish(),
    /** Xarajat moddasi: umumiy chiqimda majburiy, boshqa turlarda bo‘lmaydi. */
    expenseCategoryId: z.string().uuid().nullish(),
    /** Tavsif: umumiy kirim/chiqimda majburiy. */
    comment: z.string().trim().max(2000).default(''),
    /** true bo‘lsa yaratish va postlash bitta tranzaksiyada. */
    post: z.boolean().default(false),
  })
  .refine((d) => (d.operation === 'SUPPLIER_PAYMENT') === !!d.purchaseId, { message: 'Xaridni tanlang: ta’minotchiga to‘lov faqat xaridga bog‘lanadi.', path: ['purchaseId'] })
  .refine((d) => (d.operation === 'PURCHASE_EXPENSE') === !!d.purchaseExpenseId, { message: 'Xarid xarajatini tanlang.', path: ['purchaseExpenseId'] })
  .refine((d) => !isGeneralOp(d.operation) || d.comment.length >= 3, { message: 'Tavsifni kiriting (kamida 3 belgi).', path: ['comment'] })
  .refine((d) => d.operation !== 'GENERAL_EXPENSE' || !!d.expenseCategoryId, { message: 'Xarajat moddasini tanlang.', path: ['expenseCategoryId'] });
export type CashDto = z.infer<typeof cashSchema>;

export const accountSchema = z.object({
  companyId: z.string().uuid('Kompaniyani tanlang.'),
  name: z.string().trim().min(2, 'Nomi kamida 2 belgi.'),
  currency: currencyCode,
  active: z.boolean().default(true),
});
export type AccountDto = z.infer<typeof accountSchema>;

export const cashListQuery = listQuery.extend({
  accountId: optStr,
  operation: z.enum(OPERATION_CODES).optional(),
  status: z.enum(['DRAFT', 'POSTED', 'CANCELLED']).optional(),
  supplierId: optStr,
  expenseCategoryId: optStr,
  purchaseExpenseTypeId: optStr,
  from: isoDate.optional(),
  to: isoDate.optional(),
});
export type CashListQuery = z.infer<typeof cashListQuery>;
