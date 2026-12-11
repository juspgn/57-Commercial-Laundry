// Authenticated API surface (mounted under /api/v1 after authenticate()).
// RBAC is enforced here per route AND again inside every RPC (require_actor).
import { Router } from 'express';
import { requireRole } from './auth';
import type { Db } from './db/db';
import { adminController } from './modules/admin/admin.controller';
import { catalogController } from './modules/catalog/catalog.controller';
import { meController } from './modules/me/me.controller';
import { operationsController } from './modules/operations/operations.controller';
import { ordersRoutes } from './modules/orders/orders.routes';

export function apiRoutes(db: Db): Router {
  const r = Router();
  const staff = requireRole('Staff', 'Admin');
  const admin = requireRole('Admin');
  const me = meController(db);
  const catalog = catalogController(db);
  const ops = operationsController(db);
  const adm = adminController(db);

  // ----- Every signed-in user -----
  r.get('/me', me.me);
  r.patch('/me', me.updateMe);
  r.post('/me/addresses', me.addAddress);
  r.patch('/me/addresses/:id', me.updateAddress);
  r.delete('/me/addresses/:id', me.deleteAddress);
  r.get('/me/points', me.points);
  r.get('/me/notifications', me.notifications);
  r.post('/me/notifications/read', me.markRead);
  r.post('/me/devices', me.registerDevice);
  r.delete('/me/devices/:token', me.unregisterDevice);

  // ----- Orders, weighing, status pipeline, payments, feedback -----
  r.use(ordersRoutes(db));

  // ----- Staff + Admin: machines, inventory, counter lookups -----
  r.get('/machines', staff, ops.machines);
  r.get('/supplies', staff, ops.supplies);
  r.get('/supplies/:id/transactions', staff, ops.supplyHistory);
  r.post('/supplies/:id/restock', staff, ops.restock);
  r.get('/customers/lookup', staff, adm.lookupByMobile);
  r.get('/promos', staff, catalog.promos);

  // ----- Admin only -----
  r.patch('/machines/:id/status', admin, ops.setMachineStatus);
  r.post('/supplies', admin, ops.createSupply);
  r.patch('/supplies/:id', admin, ops.updateSupply);
  r.delete('/supplies/:id', admin, ops.removeSupply);
  r.get('/admin/services', admin, catalog.services);
  r.post('/services', admin, catalog.createService);
  r.patch('/services/:id', admin, catalog.updateService);
  r.delete('/services/:id', admin, catalog.removeService);
  r.post('/promos', admin, catalog.createPromo);
  r.delete('/promos/:id', admin, catalog.removePromo);
  r.get('/admin/dashboard', admin, adm.dashboard);
  r.get('/admin/customers', admin, adm.customers);
  r.get('/admin/customers/:id', admin, adm.customer);
  r.get('/admin/feedback', admin, adm.feedback);
  r.get('/admin/activity-logs', admin, adm.activity);
  r.get('/admin/users', admin, adm.users);
  r.patch('/admin/users/:id/role', admin, adm.setRole);
  return r;
}
