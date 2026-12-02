import { Body, Controller, Delete, Get, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Knex } from 'knex';
import { z } from 'zod';
import { InjectKnex } from '../../database/database.module';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AuthUser, PERMISSION_CODES, PERMISSION_GROUPS, PERMISSIONS } from '../../common/auth.constants';
import { conflict, forbidden, invalid, notFound } from '../../common/errors/business.exception';
import { AuditService } from '../core/audit.service';

const roleSchema = z.object({
  name: z.string().trim().min(2, 'Nomi kamida 2 belgi.').max(64, 'Nomi 64 belgidan oshmasin.'),
  description: z.string().trim().max(500).default(''),
  permissions: z.array(z.enum(PERMISSION_CODES, { message: 'Noma’lum ruxsat.' })).default([]),
});
type RoleDto = z.infer<typeof roleSchema>;

/** Rollar ro‘yxatini foydalanuvchi formasi (users.manage) va rollar bo‘limi (roles.manage) ishlatadi. */
const canSeeRoles = (u: AuthUser) => u.permissions.includes('roles.manage') || u.permissions.includes('users.manage');

@Injectable()
export class RolesService {
  constructor(@InjectKnex() private readonly db: Knex, private readonly audit: AuditService) {}

  catalog() {
    return PERMISSION_GROUPS.map((g) => ({ key: g.key, label: g.label, permissions: g.items.map(([code, label]) => ({ code, label })) }));
  }

  async list(user: AuthUser) {
    if (!canSeeRoles(user)) throw forbidden('FORBIDDEN', 'Bu amal uchun ruxsatingiz yo‘q (roles.manage).');
    const roles = await this.db('roles as r')
      .leftJoin(this.db.raw('(select role_id, count(*)::int as n from users group by role_id) as u'), 'u.role_id', 'r.id')
      .orderBy([{ column: 'r.system', order: 'desc' }, { column: 'r.name' }])
      .select('r.*', this.db.raw('coalesce(u.n, 0) as user_count'));
    const perms = await this.db('role_permissions').select('role_id', 'permission');
    return roles.map((r) => ({
      id: r.id, name: r.name, description: r.description, system: r.system, userCount: r.user_count,
      permissions: r.system ? [...PERMISSIONS] : perms.filter((p) => p.role_id === r.id && (PERMISSIONS as string[]).includes(p.permission)).map((p) => p.permission),
    }));
  }

  private async assertUniqueName(trx: Knex.Transaction, name: string, exceptId?: string) {
    const q = trx('roles').whereRaw('lower(name) = lower(?)', [name]);
    if (exceptId) q.whereNot({ id: exceptId });
    if (await q.first('id')) throw invalid('DUPLICATE', 'Bunday nomli rol bor.', 'name');
  }

  async create(dto: RoleDto, actor: AuthUser) {
    return this.db.transaction(async (trx) => {
      await this.assertUniqueName(trx, dto.name);
      const [r] = await trx('roles').insert({ name: dto.name, description: dto.description }).returning('id');
      const perms = [...new Set(dto.permissions)];
      if (perms.length) await trx('role_permissions').insert(perms.map((permission) => ({ role_id: r.id, permission })));
      await this.audit.log(trx, 'role', r.id, 'Rol yaratildi', actor.id, `${dto.name} · ${perms.length} ta ruxsat`);
      return { id: r.id };
    });
  }

  async update(id: string, dto: RoleDto, actor: AuthUser) {
    return this.db.transaction(async (trx) => {
      const cur = await trx('roles').where({ id }).forUpdate().first();
      if (!cur) throw notFound('Rol');
      if (cur.system) throw conflict('SYSTEM_LOCKED', `“${cur.name}” — tizim roli: barcha ruxsatlarga ega va o‘zgartirilmaydi.`);
      await this.assertUniqueName(trx, dto.name, id);
      const perms = [...new Set(dto.permissions)];
      // O‘z rolidan rollarni boshqarish huquqini olib qo‘yib, o‘zini bloklab qo‘ymasin
      if (actor.roleId === id && !perms.includes('roles.manage')) {
        throw invalid('SELF_LOCKOUT', 'O‘zingizning rolingizdan “Rollar va ruxsatlarni boshqarish” ruxsatini olib bo‘lmaydi.', 'permissions');
      }
      const before = (await trx('role_permissions').where({ role_id: id }).pluck('permission')) as string[];
      await trx('roles').where({ id }).update({ name: dto.name, description: dto.description, updated_at: trx.fn.now() });
      await trx('role_permissions').where({ role_id: id }).delete();
      if (perms.length) await trx('role_permissions').insert(perms.map((permission) => ({ role_id: id, permission })));
      const added = perms.filter((p) => !before.includes(p));
      const removed = before.filter((p) => !perms.includes(p as never));
      const note = [added.length ? `+ ${added.join(', ')}` : '', removed.length ? `− ${removed.join(', ')}` : ''].filter(Boolean).join('; ');
      await this.audit.log(trx, 'role', id, 'Rol tahrirlandi', actor.id, note);
      return { id };
    });
  }

  async remove(id: string, actor: AuthUser) {
    return this.db.transaction(async (trx) => {
      const cur = await trx('roles').where({ id }).forUpdate().first();
      if (!cur) throw notFound('Rol');
      if (cur.system) throw conflict('SYSTEM_LOCKED', `“${cur.name}” — tizim roli, o‘chirilmaydi.`);
      const [{ n }] = await trx('users').where({ role_id: id }).count({ n: '*' });
      if (Number(n) > 0) throw conflict('ROLE_IN_USE', `“${cur.name}” rolida ${n} ta foydalanuvchi bor — avval ularni boshqa rolga o‘tkazing.`);
      await trx('roles').where({ id }).delete();
      await this.audit.log(trx, 'role', id, 'Rol o‘chirildi', actor.id, cur.name);
      return { id };
    });
  }
}

@Controller('roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}
  /** Ruxsatlar katalogi (guruhlangan). */
  @Get('permissions') permissions() { return this.roles.catalog(); }
  @Get() list(@CurrentUser() u: AuthUser) { return this.roles.list(u); }
  @Post() @RequirePermissions('roles.manage')
  create(@Body(new ZodValidationPipe(roleSchema)) dto: RoleDto, @CurrentUser() u: AuthUser) { return this.roles.create(dto, u); }
  @Patch(':id') @RequirePermissions('roles.manage')
  update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(roleSchema)) dto: RoleDto, @CurrentUser() u: AuthUser) { return this.roles.update(id, dto, u); }
  @Delete(':id') @HttpCode(200) @RequirePermissions('roles.manage')
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return this.roles.remove(id, u); }
}

@Module({ controllers: [RolesController], providers: [RolesService] })
export class RolesModule {}
