import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SessionsService } from '../auth/sessions.service';
import { AppConfig, CONFIG } from '../config';
import { IS_PUBLIC, READ_ONLY } from './decorators';
import type { AppRequest } from './request';

/**
 * Global guard. Every route needs a signed-in user unless marked @Public().
 * Routes marked @Read() are open to visitors when the public demo is switched on;
 * anything that changes data always needs a session.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionsService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const token: string | undefined = req.cookies?.[this.config.session.cookieName];
    if (token) {
      const found = await this.sessions.resolve(token);
      if (found) {
        req.user = found.user;
        req.sessionTokenHash = found.tokenHash;
      }
    }
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    if (req.user) return true;
    if (this.config.publicDashboard && this.reflector.getAllAndOverride<boolean>(READ_ONLY, targets)) return true;
    throw new UnauthorizedException('Please sign in');
  }
}
