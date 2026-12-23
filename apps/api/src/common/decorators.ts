import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'wb:public';
export const READ_ONLY = 'wb:read';
export const MIN_ROLE = 'wb:role';

export type Role = 'viewer' | 'operator' | 'admin';
export const ROLES: Role[] = ['viewer', 'operator', 'admin'];
export const roleRank = (r: Role) => ROLES.indexOf(r);

/** No session needed (sign-in, health, the demo shop, the Bearer-checked job endpoint). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** A read: open to everyone when the public dashboard is on, otherwise needs sign-in. */
export const Read = () => SetMetadata(READ_ONLY, true);
/**
 * The lowest role that may call the route. Reads default to viewer, every change to operator;
 * people, settings and resets are admin only.
 */
export const MinRole = (role: Role) => SetMetadata(MIN_ROLE, role);
