/**
 * Boshlang‘ich ma’lumotnoma qiymatlari. Migratsiya ham, demo seed ham shu ro‘yxatdan foydalanadi —
 * keyin foydalanuvchi Ma’lumotnomalar bo‘limidan qo‘shadi/tahrirlaydi.
 */
export const DEFAULT_CURRENCIES = [
  { code: 'USD', name: 'AQSH dollari', decimals: 2 },
  { code: 'CNY', name: 'Xitoy yuani', decimals: 2 },
  { code: 'UZS', name: 'O‘zbek so‘mi', decimals: 0 },
];

/** decimals — miqdorning ruxsat etilgan kasr xonalari (dona → butun son). */
export const DEFAULT_UNITS = [
  { code: 'pcs', name: 'dona', decimals: 0 },
  { code: 'box', name: 'quti', decimals: 0 },
  { code: 'kg', name: 'kg', decimals: 3 },
  { code: 'm', name: 'm', decimals: 2 },
  { code: 'm2', name: 'm²', decimals: 2 },
];

/** ISO 3166-1 alpha-2. aliases — eski erkin matnni kodga moslash uchun (kichik harfda). */
export const DEFAULT_COUNTRIES: { code: string; name: string; aliases?: string[] }[] = [
  { code: 'UZ', name: 'O‘zbekiston', aliases: ['ozbekiston', 'o\'zbekiston', 'uzbekistan', 'узбекистан'] },
  { code: 'CN', name: 'Xitoy', aliases: ['china', 'knr', 'xitoy xalq respublikasi', 'китай'] },
  { code: 'TR', name: 'Turkiya', aliases: ['turkey', 'türkiye', 'turkiye', 'турция'] },
  { code: 'RU', name: 'Rossiya', aliases: ['russia', 'россия'] },
  { code: 'KZ', name: 'Qozog‘iston', aliases: ['qozogiston', 'kazakhstan', 'казахстан'] },
  { code: 'KG', name: 'Qirg‘iziston', aliases: ['qirgiziston', 'kyrgyzstan', 'кыргызстан'] },
  { code: 'TJ', name: 'Tojikiston', aliases: ['tajikistan', 'таджикистан'] },
  { code: 'TM', name: 'Turkmaniston', aliases: ['turkmenistan', 'туркменистан'] },
  { code: 'AF', name: 'Afg‘oniston', aliases: ['afgoniston', 'afghanistan'] },
  { code: 'IR', name: 'Eron', aliases: ['iran'] },
  { code: 'IN', name: 'Hindiston', aliases: ['india'] },
  { code: 'PK', name: 'Pokiston', aliases: ['pakistan'] },
  { code: 'AE', name: 'BAA', aliases: ['uae', 'birlashgan arab amirliklari', 'united arab emirates'] },
  { code: 'SA', name: 'Saudiya Arabistoni', aliases: ['saudi arabia'] },
  { code: 'KR', name: 'Janubiy Koreya', aliases: ['korea', 'south korea', 'koreya'] },
  { code: 'JP', name: 'Yaponiya', aliases: ['japan'] },
  { code: 'VN', name: 'Vyetnam', aliases: ['vietnam'] },
  { code: 'TH', name: 'Tailand', aliases: ['thailand'] },
  { code: 'MY', name: 'Malayziya', aliases: ['malaysia'] },
  { code: 'ID', name: 'Indoneziya', aliases: ['indonesia'] },
  { code: 'TW', name: 'Tayvan', aliases: ['taiwan'] },
  { code: 'DE', name: 'Germaniya', aliases: ['germany', 'deutschland'] },
  { code: 'IT', name: 'Italiya', aliases: ['italy'] },
  { code: 'ES', name: 'Ispaniya', aliases: ['spain'] },
  { code: 'FR', name: 'Fransiya', aliases: ['france'] },
  { code: 'PL', name: 'Polsha', aliases: ['poland'] },
  { code: 'CZ', name: 'Chexiya', aliases: ['czechia', 'czech republic'] },
  { code: 'GB', name: 'Buyuk Britaniya', aliases: ['uk', 'united kingdom', 'angliya'] },
  { code: 'NL', name: 'Niderlandiya', aliases: ['netherlands', 'gollandiya'] },
  { code: 'BY', name: 'Belarus', aliases: ['belarus'] },
  { code: 'UA', name: 'Ukraina', aliases: ['ukraine'] },
  { code: 'AZ', name: 'Ozarbayjon', aliases: ['azerbaijan'] },
  { code: 'GE', name: 'Gruziya', aliases: ['georgia'] },
  { code: 'US', name: 'AQSH', aliases: ['usa', 'united states', 'amerika'] },
];

/**
 * Xarajat moddalari. `code` — dasturdagi shartlar uchun barqaror kalit (enum): yaratilgandan keyin o‘zgarmaydi,
 * nomi esa erkin tahrirlanadi. Shartlarda nom emas, faqat kod ishlatilsin (EXPENSE_CODES).
 */
export const EXPENSE_CODES = {
  TRANSPORT: 'TRANSPORT',
  CUSTOMS: 'CUSTOMS',
  RENT: 'RENT',
  SALARY: 'SALARY',
  UTILITIES: 'UTILITIES',
  OFFICE: 'OFFICE',
  BANK_FEES: 'BANK_FEES',
  OTHER: 'OTHER',
  /** Tizim moddasi: xarid uchun to‘lov (kassa chiqimi xaridga bog‘lanadi, ta’minotchi qarzi kamayadi). */
  PURCHASE: 'PURCHASE',
  /** Tizim moddasi: xarid xarajati uchun to‘lov (kassa chiqimi xarid xarajatiga bog‘lanadi). */
  PURCHASE_EXPENSE: 'PURCHASE_EXPENSE',
  /** Tizim moddasi: ta’minotchiga to‘lov xaridga bog‘lanmasdan (ta’minotchi tanlanadi, qarz kamayadi). */
  SUPPLIER: 'SUPPLIER',
} as const;
export type ExpenseCode = (typeof EXPENSE_CODES)[keyof typeof EXPENSE_CODES];
export const EXPENSE_CODE_RE = /^[A-Z][A-Z0-9_]{1,31}$/;

export const DEFAULT_EXPENSE_CATEGORIES: { code: ExpenseCode; name: string; system?: boolean }[] = [
  { code: 'TRANSPORT', name: 'Transport va logistika' },
  { code: 'CUSTOMS', name: 'Bojxona va deklaratsiya' },
  { code: 'RENT', name: 'Ijara' },
  { code: 'SALARY', name: 'Ish haqi' },
  { code: 'UTILITIES', name: 'Kommunal xizmatlar' },
  { code: 'OFFICE', name: 'Ofis xarajatlari' },
  { code: 'BANK_FEES', name: 'Bank xizmatlari' },
  { code: 'OTHER', name: 'Boshqa xarajatlar' },
];
/** Tizim moddalari: dastur ularga kod orqali tayanadi — faolsizlantirilmaydi (20261206 migratsiyasi qo‘shadi). */
export const SYSTEM_EXPENSE_CATEGORIES: { code: ExpenseCode; name: string; system: true }[] = [
  { code: 'PURCHASE', name: 'Xarid uchun to‘lov', system: true },
  { code: 'PURCHASE_EXPENSE', name: 'Xarid xarajati uchun to‘lov', system: true },
  { code: 'SUPPLIER', name: 'Ta’minotchiga to‘lov', system: true },
];
/** 20261204 migratsiyasi uchun (o‘sha paytda kod ustuni yo‘q edi) — o‘zgartirilmasin. */
export const FALLBACK_EXPENSE_CATEGORY = 'Boshqa xarajatlar';

/**
 * Xarid xarajati turlari (alohida ma’lumotnoma): xaridga bog‘langan kassa chiqimlari (PURCHASE_EXPENSE) shu bo‘yicha guruhlanadi.
 * `code` — dastur shartlari uchun o‘zgarmas kalit (keyin tannarx taqsimlash usuli shu turlarga bog‘lanadi).
 */
export const PURCHASE_EXPENSE_CODES = {
  TRANSPORT: 'TRANSPORT',
  CUSTOMS: 'CUSTOMS',
  CERTIFICATION: 'CERTIFICATION',
  WAREHOUSE: 'WAREHOUSE',
  INSURANCE: 'INSURANCE',
  BANK_FEES: 'BANK_FEES',
  OTHER: 'OTHER',
} as const;
export type PurchaseExpenseCode = (typeof PURCHASE_EXPENSE_CODES)[keyof typeof PURCHASE_EXPENSE_CODES];
export const DEFAULT_PURCHASE_EXPENSE_TYPES: { code: PurchaseExpenseCode; name: string }[] = [
  { code: 'TRANSPORT', name: 'Transport va logistika' },
  { code: 'CUSTOMS', name: 'Bojxona to‘lovlari' },
  { code: 'CERTIFICATION', name: 'Sertifikatlash' },
  { code: 'WAREHOUSE', name: 'Ombor va yuklash-tushirish' },
  { code: 'INSURANCE', name: 'Sug‘urta' },
  { code: 'BANK_FEES', name: 'Bank komissiyasi' },
  { code: 'OTHER', name: 'Boshqa xarid xarajatlari' },
];

/** users.role CHECK constraint uchun — auth.constants.ts dagi ROLES bilan bir xil bo‘lsin. */
export const ROLE_CODES_DB = ['ADMIN', 'PURCHASE_MANAGER', 'CASHIER', 'ACCOUNTANT', 'VIEWER'];

/**
 * Boshlang‘ich rollar (RBAC). `key` — eski users.role kodi (migratsiyada moslash uchun).
 * Administrator — tizim roli: barcha ruxsatlar avtomatik, o‘zgartirilmaydi va o‘chirilmaydi.
 */
const READ_REFS = ['suppliers.read', 'expense_suppliers.read', 'clients.read', 'products.read', 'references.read'];
export const DEFAULT_ROLES: { key: string; name: string; description: string; system?: boolean; permissions: string[] }[] = [
  { key: 'ADMIN', name: 'Administrator', description: 'Barcha bo‘limlar va sozlamalar', system: true, permissions: [] },
  {
    key: 'PURCHASE_MANAGER', name: 'Xarid menejeri', description: 'Buyurtma va xaridlar',
    permissions: ['orders.read', 'orders.create', 'orders.update', 'orders.confirm', 'orders.cancel', 'purchases.read', 'purchases.create', 'purchases.update', 'purchases.post', 'purchase_expenses.manage', ...READ_REFS],
  },
  {
    key: 'CASHIER', name: 'Kassir', description: 'Kassa va to‘lovlar',
    permissions: ['orders.read', 'purchases.read', 'purchases.pay', 'purchase_expenses.pay', 'payments.read', 'payments.create', 'payments.post', 'payments.cancel', ...READ_REFS],
  },
  {
    key: 'ACCOUNTANT', name: 'Buxgalter', description: 'Akt sverka, storno, hisobotlar',
    permissions: ['orders.read', 'purchases.read', 'purchases.cancel', 'payments.read', 'payments.cancel', 'reports.read', 'reports.export', 'companies.all', ...READ_REFS],
  },
  { key: 'VIEWER', name: 'Kuzatuvchi', description: 'Faqat ko‘rish', permissions: ['orders.read', 'purchases.read', 'payments.read', 'reports.read', ...READ_REFS] },
];
