import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Knex } from 'knex';
import { InjectKnex } from '../../database/database.module';
import { AuthUser } from '../auth.constants';
import { loadRole } from '../rbac';
import { IS_PUBLIC, PERMISSIONS_KEY } from '../decorators/auth.decorators';
import { forbidden } from '../errors/business.exception';

/**
 * Global guard: JWT tekshiradi, foydalanuvchini har so‘rovda DB dan yuklaydi
 * (faolsizlantirilgan user, o‘zgargan rol yoki rol ruxsatlari darhol kuchga kiradi) va huquqlarni tekshiradi.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly jwt: JwtService, @InjectKnex() private readonly db: Knex) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('Tizimga kiring.');
    let payload: { sub: string };
    try {
      payload = await this.jwt.verifyAsync(header.slice(7));
    } catch {
      throw new UnauthorizedException('Sessiya muddati tugagan, qayta kiring.');
    }
    const user = await this.db('users').where({ id: payload.sub, active: true }).first();
    if (!user) throw new UnauthorizedException('Foydalanuvchi topilmadi yoki faolsiz.');
    const companyIds = (await this.db('user_companies as uc')
      .join('companies as c', 'c.id', 'uc.company_id')
      .where({ 'uc.user_id': user.id, 'c.active': true })
      .orderBy('c.code')
      .pluck('uc.company_id')) as string[];
    const role = await loadRole(this.db, user.role_id);
    const authUser: AuthUser = { id: user.id, name: user.name, login: user.login, roleId: user.role_id, roleName: role?.name ?? '', companyIds, permissions: role?.permissions ?? [] };
    req.user = authUser;
    const required = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, targets) ?? [];
    const missing = required.filter((p) => !authUser.permissions.includes(p as any));
    if (missing.length) throw forbidden('FORBIDDEN', `Bu amal uchun ruxsatingiz yo‘q (${missing.join(', ')}).`);
    return true;
  }
}
