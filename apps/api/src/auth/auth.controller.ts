import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { AppConfig, CONFIG } from '../config';
import { getDummyHash, hashPassword, verifyPassword } from '../common/crypto';
import { MinRole, Public, Role } from '../common/decorators';
import type { AppRequest } from '../common/request';
import { strictRateLimit } from '../common/throttle';
import { emailSchema, parse, passwordSchema } from '../common/validation';
import { DB, Db } from '../db/db';
import { ActivityService } from '../ops/activity.service';
import { SettingsService } from '../ops/settings.service';
import { SessionsService } from './sessions.service';

const signInSchema = z.object({ email: emailSchema, password: z.string().min(1, 'Enter your password').max(200) });
const passwordChangeSchema = z.object({ current: z.string().min(1, 'Enter your current password').max(200), next: passwordSchema });

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly sessions: SessionsService,
    private readonly settings: SettingsService,
    private readonly activity: ActivityService,
  ) {}

  @Public()
  @Post('sign-in')
  @HttpCode(200)
  @Throttle({ default: { limit: strictRateLimit, ttl: 60_000 } })
  async signIn(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const input = parse(signInSchema, body);
    const [user] = await this.db.query<{ id: string; email: string; name: string; role: Role; password_hash: string; disabled_at: Date | null }>(
      'select id, email, name, role, password_hash, disabled_at from users where email = $1',
      [input.email],
    );
    // Same work whether or not the email exists, so timing doesn't reveal accounts.
    const ok = await verifyPassword(input.password, user?.password_hash ?? (await getDummyHash()));
    if (!user || !ok || user.disabled_at) throw new UnauthorizedException('That email and password do not match');
    const token = await this.sessions.create(user.id);
    res.cookie(this.config.session.cookieName, token, this.sessions.cookieOptions());
    const me = { id: user.id, email: user.email, name: user.name, role: user.role };
    await this.activity.log(me, 'Signed in');
    return { user: me };
  }

  @Public()
  @Post('sign-out')
  @HttpCode(204)
  async signOut(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    if (req.sessionTokenHash) await this.sessions.revoke(req.sessionTokenHash);
    res.clearCookie(this.config.session.cookieName, { path: '/' });
  }

  /** Who is signed in, and whether visitors may look around without signing in. */
  @Public()
  @Get('me')
  async me(@Req() req: AppRequest) {
    return { user: req.user ?? null, publicDashboard: (await this.settings.get()).publicDashboard };
  }

  /** Anyone signed in can change their own password. Their other sessions are signed out. */
  @MinRole('viewer')
  @Post('password')
  @HttpCode(204)
  @Throttle({ default: { limit: strictRateLimit, ttl: 60_000 } })
  async changePassword(@Req() req: AppRequest, @Body() body: unknown) {
    const input = parse(passwordChangeSchema, body);
    const user = req.user!;
    const [row] = await this.db.query<{ password_hash: string }>('select password_hash from users where id = $1', [user.id]);
    if (!row || !(await verifyPassword(input.current, row.password_hash))) {
      throw new UnauthorizedException({ message: 'Some fields need attention', fields: { current: 'That is not your current password' } });
    }
    await this.db.query('update users set password_hash = $2 where id = $1', [user.id, await hashPassword(input.next)]);
    await this.sessions.revokeAll(user.id, req.sessionTokenHash);
    await this.activity.log(user, 'Changed their password');
  }
}
