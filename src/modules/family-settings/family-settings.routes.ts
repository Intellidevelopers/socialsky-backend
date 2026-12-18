import { Request, RequestHandler, Router } from 'express';
import { z } from 'zod';
import { ValidationError } from '../../shared/errors/app-error';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { rateLimit } from '../../shared/middleware/rate-limit.middleware';
import { sendSuccess } from '../../shared/responses/api-response';
import { breakChoices, dailyChoices } from './family-settings.schema';
import * as service from './family-settings.service';
import { User } from '../auth/auth.schema';
import * as guardian from './guardian.service';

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
router.get('/relationships', handle(owner => guardian.list(owner)));
router.post('/relationships', rateLimit('family-direct-invite', 15, 600), handle((owner, req) => {
  const body = parse(z.object({ targetId: id, role: z.enum(['guardian', 'teen']) }).strict(), req.body);
  return guardian.invite(owner, body.targetId, body.role);
}));
router.post('/relationships/:id/accept', handle((owner, req) => guardian.accept(owner, parse(id, req.params.id))));
router.post('/relationships/:id/proposals', handle((owner, req) => {
  const body = parse(z.object({ dailyMinutes: z.union([daily, z.literal(0)]).optional(), privateAccount: z.boolean().optional(), messageRequests: z.enum(['everyone', 'followers', 'nobody']).optional() }).strict().refine(v => Object.keys(v).length > 0), req.body);
  return guardian.propose(owner, parse(id, req.params.id), body);
}));
router.post('/relationships/:id/decide', handle((owner, req) => {
  const body = parse(z.object({ proposalId: id, approve: z.boolean() }).strict(), req.body);
  return guardian.decide(owner, parse(id, req.params.id), body.proposalId, body.approve);
}));
router.delete('/relationships/:id', handle((owner, req) => guardian.remove(owner, parse(id, req.params.id))));
router.get('/suggestions', rateLimit('family-suggestions', 90, 60), handle((owner, req) => {
  const { q } = parse(z.object({ q: z.string().max(100).default('') }).strict(), req.query);
  return service.suggestions(owner, q);
}));
const resources = [
  { id: 'focus', title: 'Digital Wellbeing', subtitle: 'Focus your time with tech', url: 'https://www.youtube.com/watch?v=t5QBfHN6G-4', image: 'https://i.ytimg.com/vi/t5QBfHN6G-4/hqdefault.jpg' },
  { id: 'balance', title: 'Digital Wellbeing', subtitle: 'Finding a healthy balance', url: 'https://www.youtube.com/watch?v=nKmGrpXjkGw', image: 'https://i.ytimg.com/vi/nKmGrpXjkGw/hqdefault.jpg' },
  { id: 'stress', title: 'Dealing with stress', subtitle: 'Practical ways to take a pause', url: 'https://www.emro.who.int/mhps/dealing_with_stress.html', image: null },
];
const features = async (owner: string) => {
  const user = await User.findById(owner).select('wellbeing').lean();
  const counts = user?.wellbeing?.activity;
  const badges = (['affirmation', 'sound', 'resource'] as const).flatMap(kind => [1, 5, 10].map(target => ({
    id: kind + '-' + target, kind, target, progress: Math.min(counts?.[kind] ?? 0, target), earned: (counts?.[kind] ?? 0) >= target,
    title: kind === 'affirmation' ? 'Positive moments' : kind === 'sound' ? 'Sound breaks' : 'Mindful discoveries',
  })));
  return { badges, sounds: [{ id: 'white-noise', title: 'White noise' }, { id: 'brown-noise', title: 'Brown noise' }], resources };
};
router.get('/features', handle(owner => features(owner)));
router.post('/features/activity', rateLimit('wellbeing-activity', 60, 600), handle(async (owner, req) => {
  const { kind } = parse(z.object({ kind: z.enum(['affirmation', 'sound', 'resource']) }).strict(), req.body);
  await User.updateOne({ _id: owner }, { $inc: { ['wellbeing.activity.' + kind]: 1 } });
  return features(owner);
}));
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
