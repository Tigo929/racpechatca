import { Module } from '@nestjs/common';
import { PrismaModule } from 'src/prisma/prisma.module';
import { OrderPhotoModule } from 'src/order-photo/order-photo.module';
import { TelegramModule } from 'src/telegram/telegram.module';
import {
  PrinterTaskController,
  PrinterTaskQueueController,
} from './printer-task.controller';
import { CanvasFolderService } from './canvas-folder.service';
import { ContractorChatService } from './contractor-chat.service';
import { PrinterTaskService } from './printer-task.service';

@Module({
  imports: [PrismaModule, TelegramModule, OrderPhotoModule],
  controllers: [PrinterTaskController, PrinterTaskQueueController],
  providers: [PrinterTaskService, CanvasFolderService, ContractorChatService],
})
export class PrinterTaskModule {}
