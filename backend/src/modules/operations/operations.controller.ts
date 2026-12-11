import type { Request, Response } from 'express';
import { createSupplySchema, machineStatusSchema, restockSchema, updateSupplySchema } from '@labahub/shared';
import { currentUser } from '../../auth';
import type { Db } from '../../db/db';
import { mutate, parse, rpc, uuidParam } from '../../http';
import { listMachines, listSupplies, supplyHistory } from './operations.service';

export function operationsController(db: Db) {
  return {
    async machines(_req: Request, res: Response) {
      res.json({ data: await listMachines(db) });
    },
    async setMachineStatus(req: Request, res: Response) {
      const user = currentUser(req);
      const body = parse(machineStatusSchema, req.body);
      await mutate(db, req, res, 200, (tx) => rpc(tx, 'set_machine_status', [user.id, uuidParam(req), body.status, body.note ?? null]));
    },
    async supplies(_req: Request, res: Response) {
      res.json({ data: await listSupplies(db) });
    },
    async supplyHistory(req: Request, res: Response) {
      res.json({ data: await supplyHistory(db, uuidParam(req)) });
    },
    async restock(req: Request, res: Response) {
      const user = currentUser(req);
      const body = parse(restockSchema, req.body);
      await mutate(db, req, res, 200, (tx) => rpc(tx, 'restock_supply', [user.id, uuidParam(req), body.qty, body.note ?? null]));
    },
    async createSupply(req: Request, res: Response) {
      const user = currentUser(req);
      const body = parse(createSupplySchema, req.body);
      await mutate(db, req, res, 201, (tx) => rpc(tx, 'save_supply', [user.id, null, body]));
    },
    async updateSupply(req: Request, res: Response) {
      const user = currentUser(req);
      const body = parse(updateSupplySchema, req.body);
      await mutate(db, req, res, 200, (tx) => rpc(tx, 'save_supply', [user.id, uuidParam(req), body]));
    },
    async removeSupply(req: Request, res: Response) {
      const user = currentUser(req);
      await mutate(db, req, res, 200, (tx) => rpc(tx, 'remove_supply', [user.id, uuidParam(req)]));
    },
  };
}
