import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { AuthUser, Permission } from '../auth.constants';

export const IS_PUBLIC = 'isPublic';
export const PERMISSIONS_KEY = 'permissions';
/** Token talab qilinmaydigan endpoint. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Endpoint uchun talab qilinadigan huquqlar (barchasi kerak). */
export const RequirePermissions = (...perms: Permission[]) => SetMetadata(PERMISSIONS_KEY, perms);
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest().user);
