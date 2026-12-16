import { Request, RequestHandler, Router } from 'express';
import { z } from 'zod';
import { ValidationError } from '../../shared/errors/app-error';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { rateLimit } from '../../shared/middleware/rate-limit.middleware';
import { sendSuccess } from '../../shared/responses/api-response';
import { breakChoices, dailyChoices } from './family-settings.schema';
import * as service from './family-settings.service';

const router = Router();
const code = z.string().regex(/^[a-zA-Z0-9_-]{32}$/);
const id = z.string().regex(/^[a-f0-9]{24}$/);
const username = z.string().min(1).max(128);
const daily = z.number().int().refine(value => dailyChoices.some(n => n === value));
const prefs = z.object({
  dailyMinutes: z.union([daily, z.literal(0)]).optional(),
  breakMinutes: z.number().int().refine(value => value === 0 || breakChoices.some(n => n === value)).optional(),
  liveViewing: z.boolean().optional(),
  liveUpdates: z.boolean().optional(),
}).strict().refine(value => Object.keys(value).length > 0);

function parse<T>(schema: z.ZodType<T>, body: unknown) {
  const result = schema.safeParse(body);
  if (!result.success) throw new ValidationError('Check the values and try again.');
  return result.data;
}

const handle = (action: (owner: string, req: Request) => Promise<unknown>): RequestHandler =>
  async (req, res) => {
    const { user } = req as Request & { user: { id: string } };
    res.set('Cache-Control', 'private,no-store');
    sendSuccess(res, await action(user.id, req));
  };

router.use(authenticate);
router.get('/', handle(owner => service.readSettings(owner)));
router.patch('/', handle((owner, req) => service.saveSettings(owner, parse(prefs, req.body))));
router.post('/invites', rateLimit('family-create', 10, 600), handle((owner, req) => {
  const { minutes } = parse(z.object({ minutes: daily }).strict(), req.body);
  return service.invite(owner, minutes);
}));
router.post('/preview', rateLimit('family-preview', 15, 600), handle((owner, req) => {
  const value = parse(z.object({ code }).strict(), req.body);
  return service.preview(owner, value.code);
}));
router.post('/requests', rateLimit('family-join', 10, 600), handle((owner, req) => {
  const value = parse(z.object({ code, username }).strict(), req.body);
  return service.requestPair(owner, value.code, value.username);
}));
router.post('/accept', handle((owner, req) => {
  const value = parse(z.object({ id, username }).strict(), req.body);
  return service.accept(owner, value.id, value.username);
}));
router.delete('/pair/:id', handle(async (owner, req) => {
  await service.detach(owner, parse(id, req.params.id));
  return service.readSettings(owner);
}));

export default router;
