import type { NodeRequest, NodeResponse } from "@nestjs/platform-node";

import {
  type ExceptionFilter,
  Catch,
  type ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: HttpException, host: ArgumentsHost) {
    if (exception instanceof TypeError) {
      this.logger.error(`${exception.stack}`);
      return;
    }
    // workaround for AutoOkResponseInterceptor
    if ((exception as unknown as { code: string })?.code === "ERR_HTTP_HEADERS_SENT") {
      return;
    }

    if (!(exception instanceof HttpException)) {
      return;
    }
    const ctx = host.switchToHttp();
    const status = exception.getStatus();
    const req = ctx.getRequest<NodeRequest>();
    const res = ctx.getResponse<NodeResponse>();

    if (status === HttpStatus.NOT_IMPLEMENTED) {
      this.logger.error(`${req.url} - not implemented call`);
    }

    if (res.headersSent) return;

    res.status(status).json({
      statusCode: status,
      ...(/^\/web\/contact_merge(?:\/|$)/.test(req.path) && status === HttpStatus.CONFLICT
        ? { message: exception.message } : {}),
      timestamp: new Date().toISOString(),
      path: req.url,
    });
  }
}
