import type { Request, Response } from 'express';
import { createPromoSchema, createServiceSchema, updateServiceSchema } from '@labahub/shared';
import { currentUser } from '../../auth';
import type { Db } from '../../db/db';
import { mutate, parse, rpc, uuidParam } from '../../http';
import { getSettings, listPromos, listServices } from './catalog.service';

export function catalogController(db: Db) {
  return {
    async settings(_req: Request, res: Response) {
      res.set('Cache-Control', 'public, max-age=60');
      res.json({ data: await getSettings(db) });
    },
    async services(req: Request, res: Response) {
      const includeInactive = req.user?.role === 'Admin' && req.query.all === 'true';
      res.json({ data: await listServices(db, includeInactive) });
    },
    async createService(req: Request, res: Response) {
      const user = currentUser(req);
      const body = parse(createServiceSchema, req.body);
      await mutate(db, req, res, 201, (tx) => rpc(tx, 'save_service', [user.id, null, body]));
    },
    async updateService(req: Request, res: Response) {
      const user = currentUser(req);
      const body = parse(updateServiceSchema, req.body);
      await mutate(db, req, res, 200, (tx) => rpc(tx, 'save_service', [user.id, uuidParam(req), body]));
    },
    async removeService(req: Request, res: Response) {
      const user = currentUser(req);
      await mutate(db, req, res, 200, (tx) => rpc(tx, 'remove_service', [user.id, uuidParam(req)]));
    },
    async promos(req: Request, res: Response) {
      res.json({ data: await listPromos(db, req.query.all === 'true') });
    },
    async createPromo(req: Request, res: Response) {
      const user = currentUser(req);
      const body = parse(createPromoSchema, req.body);
      await mutate(db, req, res, 201, (tx) => rpc(tx, 'create_promo', [user.id, body]));
    },
    async removePromo(req: Request, res: Response) {
      const user = currentUser(req);
      await mutate(db, req, res, 200, (tx) => rpc(tx, 'remove_promo', [user.id, uuidParam(req)]));
    },
  };
}
