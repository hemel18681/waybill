import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Read } from '../common/decorators';
import { optionalText, pageQuery, parse } from '../common/validation';
import { idempotencyKeySchema, OrdersService, placeOrderSchema } from './orders.service';

const listQuery = pageQuery.extend({
  status: z.enum(['pending', 'confirmed', 'cancelled', 'shipped']).optional(),
  q: z.string().trim().max(80).optional(),
});

@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Read()
  @Get()
  list(@Query() query: unknown) {
    return this.orders.list(parse(listQuery, query));
  }

  /** The API way in, for other systems. 202: accepted, not yet paid. 200 when the key replays an earlier order. */
  @Post()
  async place(@Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: Response) {
    const input = parse(placeOrderSchema, body);
    const idempotencyKey = parse(idempotencyKeySchema, key ?? '');
    const result = await this.orders.place(input, 'api', idempotencyKey);
    res.status(result.replayed ? 200 : 202);
    res.setHeader('Location', `/api/orders/${result.order.id}`);
    return result;
  }

  @Read()
  @Get(':id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.detail(id, { includeCustomer: false });
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { reason } = parse(z.object({ reason: optionalText(200) }), body);
    return this.orders.cancel(id, reason);
  }

  @Post(':id/ship')
  @HttpCode(200)
  ship(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.ship(id);
  }
}
