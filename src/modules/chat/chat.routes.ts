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
} from './chat.validation';

const router = Router();

router.use(authenticate);

// ── Chats ────────────────────────────────────────────────────────────────────
router.get('/', validate(chatQuerySchema), chatController.getChats);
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
router.post('/messages/:messageId/like', validate(messageIdParamSchema), chatController.likeMessage);
router.delete('/messages/:messageId/like', validate(messageIdParamSchema), chatController.unlikeMessage);
router.post('/messages/:messageId/seen', validate(messageIdParamSchema), chatController.markMessageAsSeen);
router.post('/:chatId/seen', validate(chatIdParamSchema), chatController.markChatAsSeen);

// ── Presence ─────────────────────────────────────────────────────────────────
router.get('/online-users', chatController.getOnlineUsers);

export default router;
