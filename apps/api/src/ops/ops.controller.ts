import { BadRequestException, Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { MinRole, Read, ROLES, Role } from '../common/decorators';
import type { AppRequest } from '../common/request';
import { emailSchema, nameSchema, parse, passwordSchema, uuid } from '../common/validation';
import { EVENT_TYPES } from '../events/envelope';
import { QUEUE_LABELS, QUEUES } from '../events/routing';
import { ActivityService } from './activity.service';
import { MonitorService } from './monitor.service';
import { METRIC_RANGES, MetricRange, OpsService } from './ops.service';
import { AppSettings, settingsPatchSchema } from './settings.service';
import { UsersService } from './users.service';

const queueParam = z.enum(QUEUES, { errorMap: () => ({ message: 'Unknown queue' }) });
const ids = z.array(z.string().min(1).max(200)).max(100).default([]);
const roleSchema = z.enum(ROLES as [Role, ...Role[]], { errorMap: () => ({ message: 'Pick viewer, operator or admin' }) });

const SETTING_WORDS: Partial<Record<keyof AppSettings, string>> = {
  holdWhileProviderDown: 'Wait without using tries while the provider is off',
  slowPaymentMs: 'Slow card delay',
  stuckAfterMinutes: 'Stuck after',
  autoCancelMinutes: 'Auto-cancel after',
  burstSize: 'Burst size',
  storeHourlyCap: 'Store orders per hour',
  publicDashboard: 'Public dashboard',
  visibilityTimeoutSeconds: 'Wait before a retry',
  maxReceives: 'Tries before dead letters',
  alertRules: 'Alert rules',
  alertWebhook: 'Alert webhook',
};

@Controller('ops')
export class OpsController {
  constructor(
    private readonly ops: OpsService,
    private readonly activity: ActivityService,
    private readonly users: UsersService,
    private readonly monitor: MonitorService,
  ) {}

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

  @Read()
  @Get('dead-letters')
  allDeadLetters() {
    return this.ops.allDeadLetters();
  }

  /** Sends dead letters back to their queue. No ids means all of them (Retry all). */
  @Post('queues/:queue/redrive')
  @HttpCode(200)
  async redrive(@Param('queue') queue: string, @Body() body: unknown, @Req() req: AppRequest) {
    const input = parse(z.object({ ids }), body);
    const q = parse(queueParam, queue);
    const result = await this.ops.redrive(q, input.ids);
    if (result.moved) await this.activity.log(req.user, result.moved === 1 ? 'Retried a dead letter' : `Retried ${result.moved} dead letters`, QUEUE_LABELS[q]);
    return result;
  }

  @Post('queues/:queue/discard')
  @HttpCode(200)
  async discard(@Param('queue') queue: string, @Body() body: unknown, @Req() req: AppRequest) {
    const input = parse(z.object({ ids: ids.refine((v) => v.length > 0, 'Choose the messages to discard'), reason: z.string().trim().max(200).optional() }), body);
    const q = parse(queueParam, queue);
    const result = await this.ops.discard(q, input.ids);
    if (result.discarded) await this.activity.log(req.user, result.discarded === 1 ? 'Discarded a dead letter' : `Discarded ${result.discarded} dead letters`, QUEUE_LABELS[q], input.reason || null);
    return result;
  }

  @Read()
  @Get('stuck')
  stuck() {
    return this.ops.stuck();
  }

  @Read()
  @Get('settings')
  getSettings() {
    return this.ops.getSettings();
  }

  /** Operators flip the provider switch and pause queues; every other setting is for admins. */
  @Put('settings')
  async settings(@Body() body: unknown, @Req() req: AppRequest) {
    const input = parse(settingsPatchSchema, body);
    const adminOnly = Object.keys(input).filter((k) => !['paymentProviderDown', 'paused'].includes(k));
    if (adminOnly.length && req.user?.role !== 'admin') throw new BadRequestException('Only an admin can change these settings.');
    const before = await this.ops.getSettings();
    const s = await this.ops.updateSettings(input);
    if (input.paymentProviderDown !== undefined && input.paymentProviderDown !== before.settings.paymentProviderDown) {
      await this.activity.log(req.user, input.paymentProviderDown ? 'Switched the test payment provider off' : 'Switched the test payment provider back on');
    }
    if (input.paused) {
      for (const q of QUEUES) {
        const was = before.settings.paused.includes(q);
        const now = input.paused.includes(q);
        if (was !== now) await this.activity.log(req.user, now ? 'Paused a queue' : 'Resumed a queue', QUEUE_LABELS[q]);
      }
    }
    const changed = adminOnly.filter((k) => JSON.stringify((before.settings as unknown as Record<string, unknown>)[k]) !== JSON.stringify((s as unknown as Record<string, unknown>)[k]));
    if (changed.length) await this.activity.log(req.user, 'Changed settings', changed.map((k) => SETTING_WORDS[k as keyof AppSettings] ?? k).join(', '));
    return { paymentProviderDown: s.paymentProviderDown, paused: s.paused, holdWhileProviderDown: s.holdWhileProviderDown, settings: s };
  }

  @Read()
  @Get('events')
  events(@Query() query: unknown) {
    const input = parse(
      z.object({
        type: z.enum(EVENT_TYPES).optional(),
        orderId: uuid.optional(),
        q: z.string().trim().max(20).optional(),
        before: z.coerce.number().int().positive().optional(),
        after: z.coerce.number().int().min(0).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
      }),
      query,
    );
    return this.ops.events(input);
  }

  @Post('restock')
  @HttpCode(200)
  async restock(@Req() req: AppRequest) {
    const result = await this.ops.restock();
    await this.activity.log(req.user, 'Restocked every product');
    return result;
  }

  @Read()
  @Get('products')
  products() {
    return this.ops.products();
  }

  @Patch('products/:id')
  async updateProduct(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    const input = parse(
      z.object({
        stock: z.number().int().min(0, 'At least 0').max(100000, 'At most 100000').optional(),
        restockLevel: z.number().int().min(0, 'At least 0').max(100000, 'At most 100000').optional(),
        priceCents: z.number().int().min(1, 'At least 1 cent').max(10_000_000, 'Too high').optional(),
        description: z.string().trim().max(120, 'Use at most 120 characters').optional(),
      }),
      body,
    );
    const product = await this.ops.updateProduct(String(id).slice(0, 60), input);
    const what = [input.stock !== undefined && `stock ${input.stock}`, input.restockLevel !== undefined && `restock level ${input.restockLevel}`, input.priceCents !== undefined && 'price', input.description !== undefined && 'description']
      .filter(Boolean)
      .join(', ');
    await this.activity.log(req.user, 'Changed a product', product.name, what);
    return product;
  }

  @Read()
  @Get('metrics')
  metrics(@Query() query: unknown) {
    const { range } = parse(z.object({ range: z.enum(Object.keys(METRIC_RANGES) as [MetricRange, ...MetricRange[]]).default('1h') }), query);
    return this.ops.metrics(range);
  }

  @Read()
  @Get('outbox')
  outbox() {
    return this.ops.outbox();
  }

  @Post('outbox/relay')
  @HttpCode(200)
  async relay(@Req() req: AppRequest) {
    const result = await this.ops.relayNow();
    await this.activity.log(req.user, 'Published the outbox now', null, `${result.published} events`);
    return result;
  }

  @Read()
  @Get('alerts')
  alerts() {
    return this.ops.alerts();
  }

  /** Runs the checks now instead of waiting for the next sweep. */
  @Post('alerts/check')
  @HttpCode(200)
  async checkAlerts() {
    await this.monitor.sweep();
    return this.ops.alerts();
  }

  @Read()
  @Get('activity')
  activityLog(@Query() query: unknown) {
    const input = parse(z.object({ before: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(100).default(50), q: z.string().trim().max(80).optional() }), query);
    return this.activity.list(input);
  }

  @MinRole('admin')
  @Get('users')
  listUsers() {
    return this.users.list();
  }

  @MinRole('admin')
  @Post('users')
  async createUser(@Body() body: unknown, @Req() req: AppRequest) {
    const input = parse(z.object({ email: emailSchema, name: nameSchema, role: roleSchema, password: passwordSchema }), body);
    const user = await this.users.create(input);
    await this.activity.log(req.user, 'Added a person', user.name, `Role: ${user.role}`);
    return user;
  }

  @MinRole('admin')
  @Patch('users/:id')
  async updateUser(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    const userId = parse(uuid, id);
    const input = parse(z.object({ name: nameSchema.optional(), role: roleSchema.optional(), disabled: z.boolean().optional(), password: passwordSchema.optional() }), body);
    const user = await this.users.update(req.user!, userId, input);
    const what = [
      input.role && `role ${input.role}`,
      input.disabled === true && 'turned off access',
      input.disabled === false && 'turned access back on',
      input.password && 'set a new password',
      input.name && 'renamed',
    ]
      .filter(Boolean)
      .join(', ');
    await this.activity.log(req.user, 'Changed a person', user.name, what);
    return user;
  }

  /** Clears orders, events, emails and queues. The caller types RESET to confirm. */
  @MinRole('admin')
  @Post('reset')
  @HttpCode(200)
  async reset(@Body() body: unknown, @Req() req: AppRequest) {
    parse(z.object({ confirm: z.literal('RESET', { errorMap: () => ({ message: 'Type RESET to confirm' }) }) }), body);
    const result = await this.ops.resetDemo();
    await this.activity.log(req.user, 'Reset the demo data', null, 'Orders, events, emails and queues cleared; products restocked');
    return result;
  }
}
