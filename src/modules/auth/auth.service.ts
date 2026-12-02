import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { Knex } from 'knex';
import { InjectKnex } from '../../database/database.module';
import { AuthUser } from '../../common/auth.constants';
import { loadRole } from '../../common/rbac';

@Injectable()
export class AuthService {
  constructor(@InjectKnex() private readonly db: Knex, private readonly jwt: JwtService) {}

  async login(login: string, password: string) {
    const user = await this.db('users').whereRaw('lower(login) = lower(?)', [login]).first();
    if (!user || !user.active || !(await bcrypt.compare(password, user.password_hash))) {
      throw new UnauthorizedException('Login yoki parol noto‘g‘ri.');
    }
    const token = await this.jwt.signAsync({ sub: user.id });
    return { token, user: await this.profile(user.id) };
  }

  async profile(userId: string) {
    const user = await this.db('users').where({ id: userId }).first();
    const companies = await this.db('companies as c')
      .join('user_companies as uc', 'uc.company_id', 'c.id')
      .where({ 'uc.user_id': userId, 'c.active': true })
      .orderBy('c.code')
      .select('c.id', 'c.code', 'c.name');
    const role = await loadRole(this.db, user.role_id);
    return {
      id: user.id, name: user.name, login: user.login, roleId: user.role_id,
      roleLabel: role?.name ?? '',
      permissions: role?.permissions ?? [],
      companies,
    };
  }

  me(u: AuthUser) {
    return this.profile(u.id);
  }
}
