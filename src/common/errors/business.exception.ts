import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Biznes qoidasi buzilganda tashlanadi. Javob: { error: { code, message, field? } }.
 * Xabarlar foydalanuvchiga ko‘rsatiladi, shuning uchun o‘zbek tilida.
 */
export class BusinessException extends HttpException {
  constructor(
    public readonly code: string,
    message: string,
    public readonly field?: string,
    status: HttpStatus = HttpStatus.UNPROCESSABLE_ENTITY,
  ) {
    super({ error: { code, message, field } }, status);
  }
}

export const conflict = (code: string, message: string, field?: string) =>
  new BusinessException(code, message, field, HttpStatus.CONFLICT);
export const notFound = (what: string) =>
  new BusinessException('NOT_FOUND', `${what} topilmadi.`, undefined, HttpStatus.NOT_FOUND);
export const forbidden = (code: string, message: string) =>
  new BusinessException(code, message, undefined, HttpStatus.FORBIDDEN);
export const invalid = (code: string, message: string, field?: string) =>
  new BusinessException(code, message, field, HttpStatus.UNPROCESSABLE_ENTITY);
