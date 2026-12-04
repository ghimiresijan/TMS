import { Module } from '@nestjs/common';
import { DesignsController } from './designs.controller';
import { DesignsService } from './designs.service';
import { FileStorage } from './storage';
@Module({ controllers: [DesignsController], providers: [DesignsService, FileStorage] })
export class DesignsModule {}
