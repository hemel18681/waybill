import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SessionsService } from '../auth/sessions.service';
import { AppConfig, CONFIG } from '../config';
import { SettingsService } from '../ops/settings.service';
import { IS_PUBLIC, MIN_ROLE, READ_ONLY, Role, roleRank } from './decorators';
import type { AppRequest } from './request';

const ROLE_WORDS: Record<Role, string> = { viewer: 'a viewer', operator: 'an operator', admin: 'an admin' };

/**
 * Global guard. Every route needs a signed-in user unless marked @Public().
 * Routes marked @Read() are open to visitors when the public dashboard is switched on;
 * anything that changes data needs a session with a role high enough for it.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionsService,
    private readonly settings: SettingsService,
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
    const isRead = this.reflector.getAllAndOverride<boolean>(READ_ONLY, targets) ?? false;
    if (req.user) {
      const need = this.reflector.getAllAndOverride<Role>(MIN_ROLE, targets) ?? (isRead ? 'viewer' : 'operator');
      if (roleRank(req.user.role) >= roleRank(need)) return true;
      throw new ForbiddenException(`You are signed in as ${ROLE_WORDS[req.user.role]}, and this needs ${ROLE_WORDS[need]}. Ask an admin to change your role.`);
    }
    if (isRead && (await this.settings.get()).publicDashboard) return true;
    throw new UnauthorizedException('Please sign in');
  }
}
