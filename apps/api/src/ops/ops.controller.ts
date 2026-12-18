import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { Read } from '../common/decorators';
import { parse, uuid } from '../common/validation';
import { EVENT_TYPES } from '../events/envelope';
import { QUEUES } from '../events/routing';
import { OpsService } from './ops.service';

const queueParam = z.enum(QUEUES, { errorMap: () => ({ message: 'Unknown queue' }) });
const ids = z.array(z.string().min(1).max(200)).max(100).default([]);

@Controller('ops')
export class OpsController {
  constructor(private readonly ops: OpsService) {}

  @Read()
  @Get('overview')
  overview() {
    return this.ops.overview();
  }

  @Read()
  @Get('queues')
  queues() {
    return this.ops.queues();
  }

  @Read()
  @Get('queues/:queue/dead-letters')
  deadLetters(@Param('queue') queue: string) {
    return this.ops.deadLetters(parse(queueParam, queue));
  }

  /** Sends dead letters back to their queue. No ids means all of them (Retry all). */
  @Post('queues/:queue/redrive')
  @HttpCode(200)
  redrive(@Param('queue') queue: string, @Body() body: unknown) {
    const input = parse(z.object({ ids }), body);
    return this.ops.redrive(parse(queueParam, queue), input.ids);
  }

  @Post('queues/:queue/discard')
  @HttpCode(200)
  discard(@Param('queue') queue: string, @Body() body: unknown) {
    const input = parse(z.object({ ids: ids.refine((v) => v.length > 0, 'Choose the messages to discard') }), body);
    return this.ops.discard(parse(queueParam, queue), input.ids);
  }

  @Put('settings')
  settings(@Body() body: unknown) {
    const input = parse(z.object({ paymentProviderDown: z.boolean().optional(), paused: z.array(queueParam).max(4).optional() }), body);
    return this.ops.updateSettings(input);
  }

  @Read()
  @Get('events')
  events(@Query() query: unknown) {
    const input = parse(
      z.object({
        type: z.enum(EVENT_TYPES).optional(),
        orderId: uuid.optional(),
        before: z.coerce.number().int().positive().optional(),
        limit: z.coerce.number().int().min(1).max(200).default(100),
      }),
      query,
    );
    return this.ops.events(input);
  }

  @Post('restock')
  @HttpCode(200)
  restock() {
    return this.ops.restock();
  }
}
