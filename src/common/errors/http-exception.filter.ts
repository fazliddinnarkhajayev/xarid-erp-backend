import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Response } from 'express';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exception');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse() as any;
      if (body && typeof body === 'object' && body.error?.code) return res.status(status).json(body);
      const message = typeof body === 'string' ? body : Array.isArray(body?.message) ? body.message.join('; ') : body?.message;
      const code = status === 401 ? 'UNAUTHORIZED' : status === 403 ? 'FORBIDDEN' : status === 404 ? 'NOT_FOUND' : 'HTTP_ERROR';
      return res.status(status).json({ error: { code, message: message ?? exception.message } });
    }
    const pg = exception as { code?: string; constraint?: string };
    if (pg?.code === '23505') {
      return res.status(HttpStatus.CONFLICT).json({ error: { code: 'DUPLICATE', message: 'Bunday yozuv allaqachon mavjud.', field: pg.constraint } });
    }
    if (pg?.code === '22P02') {
      return res.status(HttpStatus.NOT_FOUND).json({ error: { code: 'NOT_FOUND', message: 'Yozuv topilmadi.' } });
    }
    this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    return res.status(500).json({ error: { code: 'INTERNAL', message: 'Serverda kutilmagan xatolik.' } });
  }
}
