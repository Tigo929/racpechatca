import { Module } from '@nestjs/common';
import { TelegramModule } from 'src/telegram/telegram.module';
import { EyesLayoutStorageService } from './eyes-layout-storage.service';
import { EyesLayoutController } from './eyes-layout.controller';
import { EyesLayoutService } from './eyes-layout.service';
import {
  LayoutAskController,
  LayoutAskQueueController,
} from './layout-ask.controller';
import { LayoutAskService } from './layout-ask.service';

@Module({
  imports: [TelegramModule],
  controllers: [
    LayoutAskController,
    LayoutAskQueueController,
    EyesLayoutController,
  ],
  providers: [EyesLayoutService, EyesLayoutStorageService, LayoutAskService],
})
export class EyesLayoutModule {}
