import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { SessionsService } from '../auth/sessions.service';
import { Clock, CLOCK } from '../common/clock';
import { hashPassword } from '../common/crypto';
import type { Role } from '../common/decorators';
import type { SessionUser } from '../common/request';
import { DB, Db } from '../db/db';

type Row = { id: string; email: string; name: string; role: Role; disabled_at: Date | null; created_at: Date; last_seen: Date | null };

/** People who can sign in to the dashboard. Admins add them, set their role, reset a password or turn access off. */
@Injectable()
export class UsersService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly sessions: SessionsService,
  ) {}

  async list() {
    const rows = await this.db.query<Row>(
      `select u.id, u.email, u.name, u.role, u.disabled_at, u.created_at, (select max(last_seen_at) from sessions s where s.user_id = u.id) as last_seen
       from users u order by u.disabled_at nulls first, u.name`,
    );
    return { users: rows.map(toUser) };
  }

  async create(input: { email: string; name: string; role: Role; password: string }) {
    const [taken] = await this.db.query('select 1 from users where email = $1', [input.email]);
    if (taken) throw new ConflictException({ message: 'Some fields need attention', fields: { email: 'Someone already signs in with this email' } });
    const [row] = await this.db.query<Row>(
      `insert into users (email, name, role, password_hash, created_at) values ($1, $2, $3, $4, $5)
       returning id, email, name, role, disabled_at, created_at, null::timestamptz as last_seen`,
      [input.email, input.name, input.role, await hashPassword(input.password), this.clock.now()],
    );
    return toUser(row);
  }

  async update(actor: SessionUser, id: string, patch: { name?: string; role?: Role; disabled?: boolean; password?: string }) {
    const [row] = await this.db.query<Row>('select id, email, name, role, disabled_at, created_at, null::timestamptz as last_seen from users where id = $1', [id]);
    if (!row) throw new NotFoundException('That person is not on the list any more');
    if (id === actor.id && (patch.disabled || (patch.role && patch.role !== 'admin'))) {
      throw new BadRequestException("You can't take away your own admin access. Ask another admin.");
    }
    const losesAdmin = row.role === 'admin' && !row.disabled_at && (patch.disabled === true || (patch.role !== undefined && patch.role !== 'admin'));
    if (losesAdmin) {
      const [{ n }] = await this.db.query<{ n: number }>(`select count(*)::int as n from users where role = 'admin' and disabled_at is null`);
      if (n <= 1) throw new BadRequestException('Waybill needs at least one admin. Make someone else an admin first.');
    }
    if (patch.name !== undefined) await this.db.query('update users set name = $2 where id = $1', [id, patch.name]);
    if (patch.role !== undefined) await this.db.query('update users set role = $2 where id = $1', [id, patch.role]);
    if (patch.disabled !== undefined) await this.db.query('update users set disabled_at = $2 where id = $1', [id, patch.disabled ? this.clock.now() : null]);
    if (patch.password !== undefined) await this.db.query('update users set password_hash = $2 where id = $1', [id, await hashPassword(patch.password)]);
    // A role change or a new password takes effect at once: the person signs in again.
    if (patch.disabled || patch.password !== undefined || patch.role !== undefined) await this.sessions.revokeAll(id);
    const [fresh] = await this.db.query<Row>(
      `select u.id, u.email, u.name, u.role, u.disabled_at, u.created_at, (select max(last_seen_at) from sessions s where s.user_id = u.id) as last_seen from users u where id = $1`,
      [id],
    );
    return toUser(fresh);
  }
}

function toUser(r: Row) {
  return {
    id: r.id,
    email: r.email,
    name: r.name,
    role: r.role,
    disabled: r.disabled_at !== null,
    createdAt: new Date(r.created_at).toISOString(),
    lastSeenAt: r.last_seen ? new Date(r.last_seen).toISOString() : null,
  };
}
