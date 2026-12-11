import type { Request, Response } from 'express';
import { z } from 'zod';
import { deviceTokenSchema, savedAddressSchema, updateProfileSchema } from '@labahub/shared';
import { currentUser } from '../../auth';
import type { Db } from '../../db/db';
import { mutate, parse, rpc, uuidParam } from '../../http';
import {
  deleteAddress, getMe, getPoints, listNotifications, markNotificationsRead, registerDevice, saveAddress, unregisterDevice,
} from './me.service';

const markReadSchema = z.object({ ids: z.array(z.uuid()).max(100).optional(), all: z.boolean().optional() });

export function meController(db: Db) {
  return {
    async me(req: Request, res: Response) {
      res.json({ data: await getMe(db, currentUser(req).id) });
    },
    async updateMe(req: Request, res: Response) {
      const user = currentUser(req);
      const body = parse(updateProfileSchema, req.body);
      await mutate(db, req, res, 200, (tx) => rpc(tx, 'update_profile', [user.id, body]));
    },
    async addAddress(req: Request, res: Response) {
      const body = parse(savedAddressSchema, req.body);
      res.status(201).json({ data: await saveAddress(db, currentUser(req).id, body) });
    },
    async updateAddress(req: Request, res: Response) {
      const body = parse(savedAddressSchema, req.body);
      res.json({ data: await saveAddress(db, currentUser(req).id, body, uuidParam(req)) });
    },
    async deleteAddress(req: Request, res: Response) {
      await deleteAddress(db, currentUser(req).id, uuidParam(req));
      res.status(204).end();
    },
    async points(req: Request, res: Response) {
      res.json({ data: await getPoints(db, currentUser(req).id) });
    },
    async notifications(req: Request, res: Response) {
      res.json({ data: await listNotifications(db, currentUser(req).id) });
    },
    async markRead(req: Request, res: Response) {
      const body = parse(markReadSchema, req.body);
      const updated = await markNotificationsRead(db, currentUser(req).id, body.all || !body.ids ? 'all' : body.ids);
      res.json({ data: { updated } });
    },
    async registerDevice(req: Request, res: Response) {
      const body = parse(deviceTokenSchema, req.body);
      await registerDevice(db, currentUser(req).id, body.token, body.platform);
      res.status(204).end();
    },
    async unregisterDevice(req: Request, res: Response) {
      await unregisterDevice(db, currentUser(req).id, String(req.params.token ?? ''));
      res.status(204).end();
    },
  };
}
