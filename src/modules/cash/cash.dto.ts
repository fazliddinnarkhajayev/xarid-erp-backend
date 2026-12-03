import { z } from 'zod';
import { isoDate, listQuery, optStr } from '../../common/utils/list';
import { currencyCode } from '../../common/utils/money';

export const OPERATIONS = {
  GENERAL_INCOME: { label: 'Umumiy kirim', direction: 'IN' },
  GENERAL_EXPENSE: { label: 'Umumiy chiqim', direction: 'OUT' },
  SUPPLIER_PAYMENT: { label: 'Ta’minotchiga to‘lov', direction: 'OUT' },
  /** Xarid xarajati (majburiyat) uchun to‘lov: kassadan chiqadi, ta’minotchi qarziga ta’sir qilmaydi. */
  PURCHASE_EXPENSE: { label: 'Xarid xarajati to‘lovi', direction: 'OUT' },
  /** Ta’minotchidan vozvrat: kassaga kirim, ledger’ga REFUND (balans manfiy tomonga siljiydi). */
  SUPPLIER_REFUND: { label: 'Ta’minotchidan vozvrat', direction: 'IN' },
  /** Mijozdan to‘lov: kassaga kirim, ta’minotchi ledger’iga ta’sir qilmaydi. */
  CLIENT_PAYMENT: { label: 'Mijozdan to‘lov', direction: 'IN' },
} as const;
export type Operation = keyof typeof OPERATIONS;
export const OPERATION_CODES = Object.keys(OPERATIONS) as [Operation, ...Operation[]];
/** Kassa bo‘limidan qo‘lda kiritiladigan turlar. */
export const GENERAL_OPS = ['GENERAL_INCOME', 'GENERAL_EXPENSE'] as const;
/** API orqali yaratiladigan turlar. */
const CREATABLE = [...GENERAL_OPS, 'SUPPLIER_PAYMENT', 'SUPPLIER_REFUND', 'CLIENT_PAYMENT', 'PURCHASE_EXPENSE'] as const;
export const isSupplierOp = (op: string) => op === 'SUPPLIER_PAYMENT' || op === 'SUPPLIER_REFUND';
export const isGeneralOp = (op: string) => (GENERAL_OPS as readonly string[]).includes(op);

export const cashSchema = z
  .object({
    accountId: z.string().uuid('Kassani tanlang.'),
    date: isoDate,
    operation: z.enum(CREATABLE, { message: 'Operatsiya turini tanlang.' }),
    amount: z.coerce.number({ message: 'Summani kiriting.' }).positive('Summa 0 dan katta bo‘lsin.'),
    /** Ta’minotchi: xaridsiz SUPPLIER_PAYMENT va SUPPLIER_REFUND da majburiy (xaridli to‘lovda xariddan olinadi). */
    supplierId: z.string().uuid('Ta’minotchini tanlang.').nullish(),
    /** Mijoz: CLIENT_PAYMENT da majburiy. */
    clientId: z.string().uuid('Mijozni tanlang.').nullish(),
    /** Xarid uchun to‘lov (SUPPLIER_PAYMENT, ixtiyoriy): ta’minotchi va modda xariddan olinadi, postlanganda xaridga taqsimlanadi. */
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
  .refine((d) => !d.purchaseId || d.operation === 'SUPPLIER_PAYMENT', { message: 'Xarid faqat ta’minotchiga to‘lovda tanlanadi.', path: ['purchaseId'] })
  .refine((d) => d.operation !== 'SUPPLIER_PAYMENT' || !!d.purchaseId || !!d.supplierId, { message: 'Ta’minotchini tanlang.', path: ['supplierId'] })
  .refine((d) => d.operation !== 'SUPPLIER_REFUND' || !!d.supplierId, { message: 'Ta’minotchini tanlang.', path: ['supplierId'] })
  .refine((d) => d.operation !== 'CLIENT_PAYMENT' || !!d.clientId, { message: 'Mijozni tanlang.', path: ['clientId'] })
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
  clientId: optStr,
  expenseCategoryId: optStr,
  purchaseExpenseTypeId: optStr,
  from: isoDate.optional(),
  to: isoDate.optional(),
});
export type CashListQuery = z.infer<typeof cashListQuery>;
