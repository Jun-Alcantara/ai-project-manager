import { Module } from '@nestjs/common';
import {
  LegacyUploadsController,
  UploadsController,
} from './uploads.controller';
import { UploadsService } from './uploads.service';

@Module({
  controllers: [UploadsController, LegacyUploadsController],
  providers: [UploadsService, UploadsController],
  exports: [UploadsService],
})
export class UploadsModule {}
