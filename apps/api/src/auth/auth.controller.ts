import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { AppConfig, CONFIG } from '../config';
import { getDummyHash, verifyPassword } from '../common/crypto';
import { Public } from '../common/decorators';
import type { AppRequest } from '../common/request';
import { strictRateLimit } from '../common/throttle';
import { emailSchema, parse } from '../common/validation';
import { DB, Db } from '../db/db';
import { SessionsService } from './sessions.service';

const signInSchema = z.object({ email: emailSchema, password: z.string().min(1, 'Required').max(200) });

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly sessions: SessionsService,
  ) {}

  @Public()
  @Post('sign-in')
  @HttpCode(200)
  @Throttle({ default: { limit: strictRateLimit, ttl: 60_000 } })
  async signIn(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const input = parse(signInSchema, body);
    const [user] = await this.db.query<{ id: string; email: string; name: string; password_hash: string }>(
      'select id, email, name, password_hash from users where email = $1',
      [input.email],
    );
    // Same work whether or not the email exists, so timing doesn't reveal accounts.
    const ok = await verifyPassword(input.password, user?.password_hash ?? (await getDummyHash()));
    if (!user || !ok) throw new UnauthorizedException('That email and password do not match');
    const token = await this.sessions.create(user.id);
    res.cookie(this.config.session.cookieName, token, this.sessions.cookieOptions());
    return { user: { id: user.id, email: user.email, name: user.name } };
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
  me(@Req() req: AppRequest) {
    return { user: req.user ?? null, publicDashboard: this.config.publicDashboard };
  }
}
