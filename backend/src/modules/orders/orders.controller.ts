import type { Request, Response } from 'express';
import {
  advanceStatusSchema, cancelOrderSchema, createOrderSchema, feedbackSchema, normalizeClaimCode, ORDER_STATUSES,
  quoteOrderSchema, recordPaymentSchema, reviewPaymentSchema, weighOrderSchema, type OrderStatus,
} from '@labahub/shared';
import { currentUser } from '../../auth';
import type { Db } from '../../db/db';
import { AppError } from '../../errors';
import { clampLimit, mutate, parse, rpc, uuidParam } from '../../http';
import { getOrder, listOrders, listPendingPayments, trackPublic } from './orders.service';

export function ordersController(db: Db) {
  return {
    /** POST /orders/quote — live bill preview (validates promo/points; writes nothing) */
    async quote(req: Request, res: Response) {
      const user = currentUser(req);
      const body = parse(quoteOrderSchema, req.body);
      res.json({ data: await rpc(db, 'quote_order', [user.id, body]) });
    },

    /** POST /orders — Customer books (estimated bill); Staff/Admin enter counter orders (weighed, final bill) */
    async create(req: Request, res: Response) {
      const user = currentUser(req);
      const body = parse(createOrderSchema, req.body);
      if (user.role === 'Customer') {
        // the server decides who the customer is; never trust client-supplied identity
        delete body.customer_id;
        delete body.customer_name;
        delete body.customer_mobile;
      }
      await mutate(db, req, res, 201, (tx) => rpc(tx, 'create_order', [user.id, body]));
    },

    /** GET /orders?status=Washing,Drying&q=maria&sort=oldest&limit=30&cursor=… */
    async list(req: Request, res: Response) {
      const user = currentUser(req);
      const statuses = typeof req.query.status === 'string' && req.query.status
        ? req.query.status.split(',').map((s) => s.trim())
        : undefined;
      if (statuses?.some((s) => !(ORDER_STATUSES as readonly string[]).includes(s))) {
        throw new AppError('VALIDATION_ERROR', 'Unknown status filter');
      }
      const page = await listOrders(db, {
        customerId: user.role === 'Customer' ? user.id : undefined,
        statuses: statuses as OrderStatus[] | undefined,
        q: typeof req.query.q === 'string' && req.query.q.trim() ? req.query.q.slice(0, 60) : undefined,
        cursor: typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
        limit: clampLimit(req.query.limit),
        sort: req.query.sort === 'oldest' ? 'oldest' : 'newest',
      });
      res.json(page);
    },

    async get(req: Request, res: Response) {
      res.json({ data: await getOrder(db, currentUser(req), { id: uuidParam(req) }) });
    },

    /** GET /orders/by-code/LND-0142 (also accepts "lnd 142" from a scanner or keyboard) */
    async getByCode(req: Request, res: Response) {
      const code = normalizeClaimCode(String(req.params.code ?? ''));
      if (!code) throw new AppError('ORDER_NOT_FOUND', 'Enter a claim code like LND-0142');
      res.json({ data: await getOrder(db, currentUser(req), { code }) });
    },

    /** GET /track/LND-0163?last4=1234 (public, rate-limited) */
    async track(req: Request, res: Response) {
      const code = normalizeClaimCode(String(req.params.code ?? ''));
      const last4 = String(req.query.last4 ?? '');
      if (!code || !/^\d{4}$/.test(last4)) {
        throw new AppError('VALIDATION_ERROR', 'Enter the claim code and the last 4 digits of your mobile number');
      }
      res.json({ data: await trackPublic(db, code, last4) });
    },

    async weigh(req: Request, res: Response) {
      const user = currentUser(req);
      const body = parse(weighOrderSchema, req.body);
      await mutate(db, req, res, 200, (tx) => rpc(tx, 'record_weight', [user.id, uuidParam(req), body.items]));
    },

    async advance(req: Request, res: Response) {
      const user = currentUser(req);
      const body = parse(advanceStatusSchema, req.body);
      await mutate(db, req, res, 200, (tx) => (body.next_status === 'Cancelled'
        ? rpc(tx, 'cancel_order', [user.id, uuidParam(req), null])
        : rpc(tx, 'advance_order_status', [user.id, uuidParam(req), body.next_status, body.expected_status ?? null])));
    },

    async cancel(req: Request, res: Response) {
      const user = currentUser(req);
      const body = parse(cancelOrderSchema, req.body);
      await mutate(db, req, res, 200, (tx) => rpc(tx, 'cancel_order', [user.id, uuidParam(req), body.reason ?? null]));
    },

    async recordPayment(req: Request, res: Response) {
      const user = currentUser(req);
      const p = parse(recordPaymentSchema, req.body);
      await mutate(db, req, res, 201, (tx) => rpc(tx, 'record_payment', [
        user.id, uuidParam(req), p.method, p.amount, p.wallet_number ?? null, p.reference_no ?? null, p.kind, p.note ?? null,
      ]));
    },

    async reviewPayment(req: Request, res: Response) {
      const user = currentUser(req);
      const body = parse(reviewPaymentSchema, req.body);
      await mutate(db, req, res, 200, (tx) => rpc(tx, 'review_payment', [user.id, uuidParam(req), body.approve, body.note ?? null]));
    },

    async pendingPayments(_req: Request, res: Response) {
      res.json({ data: await listPendingPayments(db) });
    },

    async feedback(req: Request, res: Response) {
      const user = currentUser(req);
      const body = parse(feedbackSchema, req.body);
      await mutate(db, req, res, 201, (tx) => rpc(tx, 'submit_feedback', [user.id, uuidParam(req), body.rating, body.comment ?? null]));
    },
  };
}
