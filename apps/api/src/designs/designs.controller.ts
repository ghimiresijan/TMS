import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { AuthUser, CurrentUser, RequirePermissions, clientMeta } from '../common/decorators';
import { UploadDesignDto } from './designs.dto';
import { DesignsService } from './designs.service';

const uuid = () => new ParseUUIDPipe();
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

@Controller()
export class DesignsController {
  constructor(private svc: DesignsService) {}

  @Post('customers/:customerId/designs') @RequirePermissions('design:write')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5 } }))
  upload(@CurrentUser() me: AuthUser, @Param('customerId', uuid()) id: string, @UploadedFile() file: Express.Multer.File | undefined, @Body() d: UploadDesignDto, @Req() r: Request) {
    return this.svc.upload(me, id, file, d, clientMeta(r));
  }
  @Get('customers/:customerId/designs') @RequirePermissions('design:read')
  list(@CurrentUser() me: AuthUser, @Param('customerId', uuid()) id: string) { return this.svc.list(me, id); }

  /** Served only through this authenticated endpoint (no public static directory), as a private, non-sniffable image. */
  @Get('designs/:id/file') @RequirePermissions('design:read')
  async file(@CurrentUser() me: AuthUser, @Param('id', uuid()) id: string, @Res() res: Response) {
    const f = await this.svc.file(me, id);
    res.set({ 'Content-Type': f.mime, 'Content-Length': String(f.data.length), 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store', 'Content-Disposition': 'inline' });
    res.send(f.data);
  }
  @Delete('designs/:id') @HttpCode(204) @RequirePermissions('design:write')
  async remove(@CurrentUser() me: AuthUser, @Param('id', uuid()) id: string, @Req() r: Request) { await this.svc.remove(me, id, clientMeta(r)); }
}
