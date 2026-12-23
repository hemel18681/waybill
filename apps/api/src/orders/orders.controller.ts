import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Read } from '../common/decorators';
import type { AppRequest } from '../common/request';
import { optionalText, pageQuery, parse } from '../common/validation';
import { ActivityService } from '../ops/activity.service';
import { SettingsService } from '../ops/settings.service';
import { idempotencyKeySchema, OrdersService, placeOrderSchema } from './orders.service';

const listQuery = pageQuery.extend({
  status: z.enum(['pending', 'confirmed', 'cancelled', 'shipped']).optional(),
  q: z.string().trim().max(80).optional(),
});

@Controller('orders')
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly activity: ActivityService,
    private readonly settings: SettingsService,
  ) {}

  @Read()
  @Get()
  list(@Query() query: unknown) {
    return this.orders.list(parse(listQuery, query));
  }

  /** The API way in, for other systems. 202: accepted, not yet paid. 200 when the key replays an earlier order. */
  @Post()
  async place(@Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: Response) {
    const input = parse(placeOrderSchema, body);
    const { 'Idempotency-Key': idempotencyKey } = parse(z.object({ 'Idempotency-Key': idempotencyKeySchema }), { 'Idempotency-Key': key ?? '' });
    const result = await this.orders.place(input, 'api', idempotencyKey);
    res.status(result.replayed ? 200 : 202);
    res.setHeader('Location', `/api/orders/${result.order.id}`);
    return result;
  }

  /** By id or by number: /orders/66 and /orders/#66 open the same page as the id. */
  @Read()
  @Get(':ref')
  async detail(@Param('ref') ref: string) {
    const id = await this.orders.resolve(ref);
    const [detail, deadLetters, settings] = await Promise.all([this.orders.detail(id, { includeCustomer: false }), this.orders.deadLettersFor(id), this.settings.get()]);
    const held = detail.order.status === 'pending' && detail.payment === null && settings.paymentProviderDown;
    return { ...detail, deadLetters, waitingForProvider: held };
  }

  @Post(':ref/cancel')
  @HttpCode(200)
  async cancel(@Param('ref') ref: string, @Body() body: unknown, @Req() req: AppRequest) {
    const { reason } = parse(z.object({ reason: optionalText(200) }), body);
    const id = await this.orders.resolve(ref);
    const order = await this.orders.cancel(id, reason);
    await this.activity.log(req.user, 'Cancelled an order', `#${order?.number}`, reason);
    return order;
  }

  @Post(':ref/ship')
  @HttpCode(200)
  async ship(@Param('ref') ref: string, @Req() req: AppRequest) {
    const id = await this.orders.resolve(ref);
    const order = await this.orders.ship(id);
    await this.activity.log(req.user, 'Marked an order shipped', `#${order?.number}`);
    return order;
  }
}
