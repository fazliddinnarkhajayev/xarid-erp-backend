import { Knex } from 'knex';
import { isPermission, Permission, PERMISSIONS } from './auth.constants';

export interface RoleInfo { id: string; name: string; system: boolean; permissions: Permission[] }

/** Rol va uning ruxsatlari. Tizim roli (Administrator) — katalogdagi barcha ruxsatlar. */
export async function loadRole(db: Knex | Knex.Transaction, roleId: string): Promise<RoleInfo | null> {
  const r = await db('roles').where({ id: roleId }).first('id', 'name', 'system');
  if (!r) return null;
  if (r.system) return { id: r.id, name: r.name, system: true, permissions: [...PERMISSIONS] };
  const perms = (await db('role_permissions').where({ role_id: roleId }).pluck('permission')) as string[];
  return { id: r.id, name: r.name, system: false, permissions: perms.filter(isPermission) };
}
