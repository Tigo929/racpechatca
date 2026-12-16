import { ArrayMaxSize, ArrayMinSize, IsArray, IsUUID } from 'class-validator';
import { BULK_ASSIGN_LIMIT } from '../bulk-assign';

export class DtoBulkAssign {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(BULK_ASSIGN_LIMIT)
  @IsUUID('all', { each: true })
  ids!: string[];

  @IsUUID()
  executorId!: string;
}
