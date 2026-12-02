import { CM_READ_ACTION } from '../constants';
import type { ActorContext } from './types';

/** Whether the admin user may read a content type in the Content Manager. */
export const canReadType = (ctx: any, uid: string): boolean => {
  const ability = ctx.state?.userAbility;
  if (!ability || typeof ability.can !== 'function') {
    return false;
  }
  return Boolean(ability.can(CM_READ_ACTION, uid));
};

/** The acting admin user, for audit log lines. */
export const getActor = (ctx: any): ActorContext => ({ userId: ctx.state?.user?.id ?? null });
