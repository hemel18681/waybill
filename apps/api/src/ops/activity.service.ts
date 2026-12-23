import { Inject, Injectable } from '@nestjs/common';
import { Clock, CLOCK } from '../common/clock';
import type { SessionUser } from '../common/request';
import { DB, Db } from '../db/db';

export interface ActivityEntry {
  id: number;
  at: string;
  userName: string;
  action: string;
  target: string | null;
  detail: string | null;
}

/** The Activity page: who switched, retried, cancelled or changed what, newest first. */
@Injectable()
export class ActivityService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async log(user: SessionUser | null | undefined, action: string, target: string | null = null, detail: string | null = null) {
    await this.db.query('insert into activity (at, user_id, user_name, action, target, detail) values ($1, $2, $3, $4, $5, $6)', [
      this.clock.now(),
      user?.id ?? null,
      user?.name ?? 'Waybill',
      action,
      target,
      detail?.slice(0, 500) ?? null,
    ]);
  }

  async list(filter: { before?: number; limit: number; q?: string }) {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.before) {
      params.push(filter.before);
      where.push(`id < $${params.length}`);
    }
    if (filter.q) {
      params.push(`%${filter.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
      where.push(`(user_name ilike $${params.length} or action ilike $${params.length} or coalesce(target, '') ilike $${params.length})`);
    }
    params.push(filter.limit + 1);
    const rows = await this.db.query<{ id: number; at: Date; user_name: string; action: string; target: string | null; detail: string | null }>(
      `select id, at, user_name, action, target, detail from activity ${where.length ? `where ${where.join(' and ')}` : ''} order by id desc limit $${params.length}`,
      params,
    );
    const more = rows.length > filter.limit;
    return {
      entries: rows.slice(0, filter.limit).map((r) => ({ id: Number(r.id), at: new Date(r.at).toISOString(), userName: r.user_name, action: r.action, target: r.target, detail: r.detail })),
      more,
    };
  }
}
