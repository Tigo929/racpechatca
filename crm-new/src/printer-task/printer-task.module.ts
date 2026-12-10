import { Module } from '@nestjs/common';
import { PrismaModule } from 'src/prisma/prisma.module';
import { TelegramModule } from 'src/telegram/telegram.module';
import {
  PrinterTaskController,
  PrinterTaskQueueController,
} from './printer-task.controller';
import { PrinterTaskService } from './printer-task.service';

@Module({
  imports: [PrismaModule, TelegramModule],
  controllers: [PrinterTaskController, PrinterTaskQueueController],
  providers: [PrinterTaskService],
})
export class PrinterTaskModule {}
