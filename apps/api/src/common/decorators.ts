import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'wb:public';
export const READ_ONLY = 'wb:read';

/** No session needed (sign-in, health, the demo shop, the Bearer-checked job endpoint). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** A read: open to everyone when PUBLIC_DASHBOARD is on, otherwise needs sign-in. */
export const Read = () => SetMetadata(READ_ONLY, true);
