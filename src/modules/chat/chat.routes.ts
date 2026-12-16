import { body, query, param } from 'express-validator';
import { Types } from 'mongoose';
import { rateLimit } from '../../shared/middleware/rate-limit.middleware';
import { decideRequest, listRequests, requestConversation } from './message-requests';
import { Router } from 'express';
import { chatController } from './chat.controller';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { validate } from '../../shared/middleware/validate.middleware';
import { postUpload } from '../../shared/middleware/upload.middleware';
import {
  sendMessageSchema,
  chatQuerySchema,
  messageQuerySchema,
  messageIdParamSchema,
  editMessageSchema,
  chatIdParamSchema,
  recipientIdParamSchema,
  reactToMessageSchema,
} from './chat.validation';

const router = Router();

router.use(authenticate);

router.get('/requests', validate([query('before').optional().isString().isMongoId()]), async (req, res) => {
  const data = await listRequests(new Types.ObjectId((req as any).user.id), req.query.before as string | undefined);
  res.set('Cache-Control', 'private,no-store').json({ status: 'success', data });
});

router.post('/requests', rateLimit('chat-request', 10, 3600), validate([
  body('recipientId').isString().isMongoId(),
  body('note').isString().bail().trim().custom((note: string) => note.length > 0 && note.length <= 240),
]), async (req, res) => {
  const data = await requestConversation(new Types.ObjectId((req as any).user.id),
    new Types.ObjectId(req.body.recipientId), req.body.note);
  res.json({ status: 'success', data });
});

router.patch('/requests/:id', validate([
  param('id').isMongoId(), body('decision').isString().isIn(['accept', 'decline']),
]), async (req, res) => {
  const data = await decideRequest(new Types.ObjectId((req as any).user.id),
    new Types.ObjectId(String(req.params.id)), req.body.decision);
  res.json({ status: 'success', data });
});

// ── Chats ────────────────────────────────────────────────────────────────────
router.get('/', validate(chatQuerySchema), chatController.getChats);
router.get('/:chatId/peer', validate(chatIdParamSchema), chatController.getChatPeer);
router.get('/recipient/:recipientId', validate(recipientIdParamSchema), chatController.getChatByRecipient);
router.delete('/:chatId', validate(chatIdParamSchema), chatController.deleteChat);

// ── Messages ─────────────────────────────────────────────────────────────────
router.get('/:chatId/messages', validate(messageQuerySchema), chatController.getMessages);
router.post(
  '/messages',
  postUpload.array('files', 5),
  validate(sendMessageSchema),
  chatController.sendMessage
);
router.patch(
  '/messages/:messageId',
  validate([...messageIdParamSchema, ...editMessageSchema]),
  chatController.editMessage
);
router.delete('/messages/:messageId', validate(messageIdParamSchema), chatController.deleteMessage);
router.delete(
  '/messages/:messageId/me',
  validate(messageIdParamSchema),
  chatController.deleteMessageForMe
);
router.post(
  '/messages/:messageId/react',
  validate([...messageIdParamSchema, ...reactToMessageSchema]),
  chatController.reactToMessage
);
router.post('/messages/:messageId/seen', validate(messageIdParamSchema), chatController.markMessageAsSeen);
router.post('/:chatId/seen', validate(chatIdParamSchema), chatController.markChatAsSeen);

// ── Presence ─────────────────────────────────────────────────────────────────
router.get('/online-users', chatController.getOnlineUsers);

export default router;
