import { Module } from '@nestjs/common';
import { EyesLayoutStorageService } from './eyes-layout-storage.service';
import { EyesLayoutController } from './eyes-layout.controller';
import { EyesLayoutService } from './eyes-layout.service';

@Module({
  controllers: [EyesLayoutController],
  providers: [EyesLayoutService, EyesLayoutStorageService],
})
export class EyesLayoutModule {}
