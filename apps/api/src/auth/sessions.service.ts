import { Inject, Injectable } from '@nestjs/common';
import { AppConfig, CONFIG } from '../config';
import { Clock, CLOCK } from '../common/clock';
import { randomToken, sha256 } from '../common/crypto';
import type { Role } from '../common/decorators';
import type { SessionUser } from '../common/request';
import { DB, Db } from '../db/db';

const DAY = 24 * 60 * 60 * 1000;
const TOUCH_EVERY = 60 * 60 * 1000;

/** Cookie sessions: a random token in an HTTP-only cookie, only its SHA-256 stored. */
@Injectable()
export class SessionsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async create(userId: string): Promise<string> {
    const token = randomToken();
    await this.db.query('insert into sessions (user_id, token_hash, expires_at, last_seen_at) values ($1, $2, $3, $4)', [
      userId,
      sha256(token),
      this.expiry(),
      this.clock.now(),
    ]);
    return token;
  }

  /** Looks up a cookie token. Slides the expiry forward at most once an hour to keep writes low. */
  async resolve(token: string): Promise<{ user: SessionUser; tokenHash: string } | null> {
    const tokenHash = sha256(token);
    const [row] = await this.db.query<{ session_id: string; expires_at: Date; last_seen_at: Date; id: string; email: string; name: string; role: Role }>(
      `select s.id as session_id, s.expires_at, s.last_seen_at, u.id, u.email, u.name, u.role
         from sessions s join users u on u.id = s.user_id
        where s.token_hash = $1 and u.disabled_at is null`,
      [tokenHash],
    );
    if (!row) return null;
    const now = this.clock.now().getTime();
    if (new Date(row.expires_at).getTime() <= now) {
      await this.db.query('delete from sessions where id = $1', [row.session_id]);
      return null;
    }
    if (now - new Date(row.last_seen_at).getTime() > TOUCH_EVERY) {
      await this.db.query('update sessions set last_seen_at = $2, expires_at = $3 where id = $1', [row.session_id, this.clock.now(), this.expiry()]);
    }
    return { tokenHash, user: { id: row.id, email: row.email, name: row.name, role: row.role } };
  }

  async revoke(tokenHash: string) {
    await this.db.query('delete from sessions where token_hash = $1', [tokenHash]);
  }

  /** Signs a person out everywhere (disabled, or their password changed), except the session in `keep`. */
  async revokeAll(userId: string, keep?: string) {
    await this.db.query('delete from sessions where user_id = $1 and token_hash is distinct from $2', [userId, keep ?? null]);
  }

  cookieOptions() {
    return {
      httpOnly: true,
      sameSite: 'lax' as const,
      secure: this.config.session.secure,
      path: '/',
      maxAge: this.config.session.ttlDays * DAY,
    };
  }

  private expiry() {
    return new Date(this.clock.now().getTime() + this.config.session.ttlDays * DAY);
  }
}
