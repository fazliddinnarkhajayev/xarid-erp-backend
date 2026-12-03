/**
 * Ruxsatlar katalogi (RBAC). Ruxsatlar kodda belgilanadi — har biri endpoint’lardagi
 * @RequirePermissions va UI’dagi can() tekshiruvlariga mos keladi. Rollar va ularga berilgan
 * ruxsatlar esa bazada (roles, role_permissions) saqlanadi va Ma’lumotnomalar → Rollar bo‘limida boshqariladi.
 */
export const PERMISSION_GROUPS = [
  { key: 'orders', label: 'Xarid buyurtmalari', items: [
    ['orders.read', 'Ko‘rish (bo‘lim)'], ['orders.create', 'Yaratish'], ['orders.update', 'Tahrirlash'],
    ['orders.confirm', 'Tasdiqlash'], ['orders.cancel', 'Bekor qilish'],
  ] },
  { key: 'purchases', label: 'Amaldagi xaridlar', items: [
    ['purchases.read', 'Ko‘rish (bo‘lim)'], ['purchases.create', 'Yaratish'], ['purchases.update', 'Tahrirlash'],
    ['purchases.post', 'Postlash'], ['purchases.cancel', 'Bekor qilish (storno)'], ['purchases.pay', 'Xarid uchun to‘lov qilish'],
  ] },
  { key: 'purchase_expenses', label: 'Xarid xarajatlari', items: [
    ['purchase_expenses.manage', 'Qo‘shish, tahrirlash, bekor qilish'], ['purchase_expenses.pay', 'Xarajatni to‘lash'],
  ] },
  { key: 'payments', label: 'Kassa', items: [
    ['payments.read', 'Ko‘rish (bo‘lim)'], ['payments.create', 'Kirim/chiqim: umumiy, ta’minotchi, mijoz'], ['payments.post', 'Postlash'], ['payments.cancel', 'Bekor qilish'],
  ] },
  { key: 'suppliers', label: 'Ta’minotchilar', items: [
    ['suppliers.read', 'Ko‘rish (bo‘lim)'], ['suppliers.manage', 'Qo‘shish va tahrirlash'],
  ] },
  { key: 'expense_suppliers', label: 'Xarajat ta’minotchilari', items: [
    ['expense_suppliers.read', 'Ko‘rish (bo‘lim)'], ['expense_suppliers.manage', 'Qo‘shish va tahrirlash'],
  ] },
  { key: 'clients', label: 'Mijozlar', items: [
    ['clients.read', 'Ko‘rish (bo‘lim)'], ['clients.manage', 'Qo‘shish va tahrirlash'],
  ] },
  { key: 'products', label: 'Mahsulotlar', items: [
    ['products.read', 'Ko‘rish (bo‘lim)'], ['products.manage', 'Qo‘shish va tahrirlash'],
  ] },
  { key: 'reports', label: 'Hisobotlar', items: [
    ['reports.read', 'Ko‘rish (bo‘lim)'], ['reports.export', 'Eksport'],
  ] },
  { key: 'references', label: 'Ma’lumotnomalar', items: [
    ['references.read', 'Ko‘rish (bo‘lim)'], ['references.manage', 'Omborlar, kassalar, lug‘atlarni boshqarish'],
  ] },
  { key: 'admin', label: 'Kirish va tashkilot', items: [
    ['users.manage', 'Foydalanuvchilarni boshqarish'], ['roles.manage', 'Rollar va ruxsatlarni boshqarish'],
    ['companies.manage', 'Kompaniyalarni boshqarish'], ['companies.all', 'Barcha kompaniyalar bo‘yicha ko‘rish'],
  ] },
] as const;

type Items = (typeof PERMISSION_GROUPS)[number]['items'][number];
export type Permission = Items[0];
export const PERMISSIONS = PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => i[0])) as Permission[];
export const PERMISSION_CODES = PERMISSIONS as [Permission, ...Permission[]];
export const PERMISSION_LABELS = Object.fromEntries(PERMISSION_GROUPS.flatMap((g) => g.items.map(([c, l]) => [c, `${g.label}: ${l}`]))) as Record<Permission, string>;
export const isPermission = (p: string): p is Permission => (PERMISSIONS as string[]).includes(p);

export interface AuthUser {
  id: string;
  name: string;
  login: string;
  roleId: string;
  roleName: string;
  companyIds: string[];
  permissions: readonly Permission[];
}
