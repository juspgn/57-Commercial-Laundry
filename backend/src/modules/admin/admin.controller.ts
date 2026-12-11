import type { Request, Response } from 'express';
import { MOBILE_RE, digitsOnly, ROLES, setRoleSchema } from '@labahub/shared';
import { currentUser } from '../../auth';
import type { Db } from '../../db/db';
import { AppError } from '../../errors';
import { clampLimit, mutate, parse, rpc, uuidParam } from '../../http';
import { getCustomer, listActivity, listCustomers, listFeedback, listUsers, lookupCustomerByMobile } from './admin.service';

export function adminController(db: Db) {
  return {
    async dashboard(req: Request, res: Response) {
      const user = currentUser(req);
      const days = clampLimit(req.query.days, 7, 90);
      res.json({ data: await rpc(db, 'dashboard_summary', [user.id, days]) });
    },
    async customers(req: Request, res: Response) {
      res.json({ data: await listCustomers(db, typeof req.query.q === 'string' ? req.query.q.slice(0, 60) : undefined) });
    },
    async customer(req: Request, res: Response) {
      res.json({ data: await getCustomer(db, uuidParam(req)) });
    },
    async lookupByMobile(req: Request, res: Response) {
      const mobile = digitsOnly(String(req.query.mobile ?? ''));
      if (!MOBILE_RE.test(mobile)) throw new AppError('VALIDATION_ERROR', 'Mobile number must be 11 digits starting with 09');
      res.json({ data: await lookupCustomerByMobile(db, mobile) });
    },
    async feedback(req: Request, res: Response) {
      res.json({ data: await listFeedback(db, clampLimit(req.query.limit, 100, 500)) });
    },
    async activity(req: Request, res: Response) {
      const before = req.query.cursor ? Number(req.query.cursor) : undefined;
      if (before !== undefined && !Number.isInteger(before)) throw new AppError('VALIDATION_ERROR', 'Invalid cursor');
      res.json(await listActivity(db, {
        action: typeof req.query.action === 'string' && req.query.action ? req.query.action : undefined,
        entityType: typeof req.query.entity === 'string' && req.query.entity ? req.query.entity : undefined,
        q: typeof req.query.q === 'string' && req.query.q ? req.query.q.slice(0, 60) : undefined,
        beforeId: before,
        limit: clampLimit(req.query.limit, 50, 200),
      }));
    },
    async users(req: Request, res: Response) {
      const role = typeof req.query.role === 'string' && (ROLES as readonly string[]).includes(req.query.role) ? req.query.role : undefined;
      res.json({ data: await listUsers(db, role) });
    },
    async setRole(req: Request, res: Response) {
      const user = currentUser(req);
      const body = parse(setRoleSchema, req.body);
      await mutate(db, req, res, 200, (tx) => rpc(tx, 'set_user_role', [user.id, uuidParam(req), body.role]));
    },
  };
}
