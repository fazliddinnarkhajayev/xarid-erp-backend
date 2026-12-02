import { Body, Controller, Get, Injectable, Module, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { Knex } from 'knex';
import { z } from 'zod';
import { InjectKnex } from '../../database/database.module';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../common/auth.constants';
import { invalid, notFound } from '../../common/errors/business.exception';
import { AuditService } from '../core/audit.service';

const userSchema = z.object({
  name: z.string().trim().min(2, 'Ism kamida 2 belgi.'),
  login: z.string().trim().min(3, 'Login kamida 3 belgi.').regex(/^[a-z0-9._-]+$/i, 'Login faqat lotin harf, raqam va . _ - dan iborat.'),
  password: z.string().min(6, 'Parol kamida 6 belgi.').optional(),
  roleId: z.string({ message: 'Rolni tanlang.' }).uuid('Rolni tanlang.'),
  companyIds: z.array(z.string().uuid()).min(1, 'Kamida bitta kompaniya biriktiring.'),
  active: z.boolean().default(true),
});
type UserDto = z.infer<typeof userSchema>;

@Injectable()
export class UsersService {
  constructor(@InjectKnex() private readonly db: Knex, private readonly audit: AuditService) {}

  async list() {
    const users = await this.db('users as u').join('roles as r', 'r.id', 'u.role_id').orderBy('u.name')
      .select('u.id', 'u.name', 'u.login', 'u.role_id', 'r.name as role_name', 'u.active', 'u.created_at');
    const links = await this.db('user_companies').select('user_id', 'company_id');
    return users.map((u) => ({
      id: u.id, name: u.name, login: u.login, roleId: u.role_id, roleLabel: u.role_name, active: u.active, createdAt: u.created_at,
      companyIds: links.filter((l) => l.user_id === u.id).map((l) => l.company_id),
    }));
  }

  private async role(trx: Knex.Transaction, roleId: string) {
    const r = await trx('roles').where({ id: roleId }).first('id', 'name');
    if (!r) throw invalid('VALIDATION', 'Rol topilmadi.', 'roleId');
    return r;
  }

  async create(dto: UserDto, actor: AuthUser) {
    if (!dto.password) throw invalid('VALIDATION', 'Parolni kiriting.', 'password');
    return this.db.transaction(async (trx) => {
      const role = await this.role(trx, dto.roleId);
      if (await trx('users').whereRaw('lower(login) = lower(?)', [dto.login]).first('id')) throw invalid('DUPLICATE', 'Bu login band.', 'login');
      const [u] = await trx('users')
        .insert({ name: dto.name, login: dto.login.toLowerCase(), role_id: role.id, active: dto.active, password_hash: await bcrypt.hash(dto.password!, 10) })
        .returning('id');
      await trx('user_companies').insert(dto.companyIds.map((c) => ({ user_id: u.id, company_id: c })));
      await this.audit.log(trx, 'user', u.id, 'Foydalanuvchi yaratildi', actor.id, `${dto.login} · ${role.name}`);
      return { id: u.id };
    });
  }

  async update(id: string, dto: UserDto, actor: AuthUser) {
    return this.db.transaction(async (trx) => {
      const cur = await trx('users').where({ id }).forUpdate().first();
      if (!cur) throw notFound('Foydalanuvchi');
      const role = await this.role(trx, dto.roleId);
      if (id === actor.id && (!dto.active || role.id !== cur.role_id)) throw invalid('SELF_LOCKOUT', 'O‘zingizning rolingiz yoki faolligingizni o‘zgartira olmaysiz.');
      if (await trx('users').whereRaw('lower(login) = lower(?)', [dto.login]).whereNot({ id }).first('id')) throw invalid('DUPLICATE', 'Bu login band.', 'login');
      const patch: Record<string, unknown> = { name: dto.name, login: dto.login.toLowerCase(), role_id: role.id, active: dto.active, updated_at: trx.fn.now() };
      if (dto.password) patch.password_hash = await bcrypt.hash(dto.password, 10);
      await trx('users').where({ id }).update(patch);
      await trx('user_companies').where({ user_id: id }).delete();
      await trx('user_companies').insert(dto.companyIds.map((c) => ({ user_id: id, company_id: c })));
      await this.audit.log(trx, 'user', id, 'Foydalanuvchi tahrirlandi', actor.id, role.id !== cur.role_id ? `Rol: ${role.name}` : '');
      return { id };
    });
  }
}

@Controller('users')
@RequirePermissions('users.manage')
export class UsersController {
  constructor(private readonly users: UsersService) {}
  @Get() list() { return this.users.list(); }
  @Post() create(@Body(new ZodValidationPipe(userSchema)) dto: UserDto, @CurrentUser() u: AuthUser) { return this.users.create(dto, u); }
  @Patch(':id') update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(userSchema)) dto: UserDto, @CurrentUser() u: AuthUser) { return this.users.update(id, dto, u); }
}

@Module({ controllers: [UsersController], providers: [UsersService] })
export class UsersModule {}
