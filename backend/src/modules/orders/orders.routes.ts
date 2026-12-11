import { Router } from 'express';
import { requireRole } from '../../auth';
import type { Db } from '../../db/db';
import { ordersController } from './orders.controller';

/** Mounted after authenticate(). Role checks here; ownership + business rules in the RPCs. */
export function ordersRoutes(db: Db): Router {
  const c = ordersController(db);
  const staff = requireRole('Staff', 'Admin');
  const r = Router();

  r.post('/orders/quote', c.quote);
  r.post('/orders', c.create);
  r.get('/orders', c.list);
  r.get('/orders/by-code/:code', c.getByCode);
  r.get('/orders/:id', c.get);
  r.post('/orders/:id/cancel', c.cancel);
  r.post('/orders/:id/payments', c.recordPayment);           // customer → Pending e-wallet; staff → Verified
  r.post('/orders/:id/feedback', requireRole('Customer'), c.feedback);

  r.post('/orders/:id/weigh', staff, c.weigh);
  r.post('/orders/:id/status', staff, c.advance);
  r.get('/payments/pending', staff, c.pendingPayments);
  r.post('/payments/:id/review', staff, c.reviewPayment);
  return r;
}
