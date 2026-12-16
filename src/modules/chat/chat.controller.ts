import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { chatService } from './chat.service';
import logger from '../../shared/logger';

export class ChatController {
  getChatPeer = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = new Types.ObjectId((req as any).user.id);
      const data = await chatService.getChatPeer(userId, req.params.chatId as string);
      res.status(200).json({ status: 'success', data });
    } catch (error) {
      next(error);
    }
  };

  getChats = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const result = await chatService.getChats(new Types.ObjectId(userId), req.query as any);
      res.status(200).json({
        status: 'success',
        data: result,
      });
    } catch (err) {
      logger.error('Error in getChats:', err);
      next(err);
    }
  };

  getChatByRecipient = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const { recipientId } = req.params;
      const chat = await chatService.getChatByRecipient(new Types.ObjectId(userId), recipientId as string);
      res.status(200).json({
        status: 'success',
        data: chat,
      });
    } catch (err) {
      logger.error('Error in getChatByRecipient:', err);
      next(err);
    }
  };

  getMessages = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const result = await chatService.getMessages(req.params.chatId as string, new Types.ObjectId(userId), req.query as any);
      res.status(200).json({
        status: 'success',
        data: result,
      });
    } catch (err) {
      logger.error('Error in getMessages:', err);
      next(err);
    }
  };

  sendMessage = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const files = req.files as Express.Multer.File[];
      const message = await chatService.sendMessage(new Types.ObjectId(userId), req.body, files);
      res.status(201).json({
        status: 'success',
        data: message,
      });
    } catch (err) {
      logger.error('Error in sendMessage:', err);
      next(err);
    }
  };

  deleteMessage = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      await chatService.deleteMessage(req.params.messageId as string, new Types.ObjectId(userId));
      res.status(200).json({
        status: 'success',
        message: 'Message deleted',
      });
    } catch (err) {
      logger.error('Error in deleteMessage:', err);
      next(err);
    }
  };

  deleteMessageForMe = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      await chatService.deleteMessageForMe(req.params.messageId as string, new Types.ObjectId(userId));
      res.status(200).json({
        status: 'success',
        message: 'Message deleted for you',
      });
    } catch (err) {
      logger.error('Error in deleteMessageForMe:', err);
      next(err);
    }
  };

  editMessage = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const message = await chatService.editMessage(
        req.params.messageId as string,
        new Types.ObjectId(userId),
        req.body.text
      );
      res.status(200).json({
        status: 'success',
        data: message,
      });
    } catch (err) {
      logger.error('Error in editMessage:', err);
      next(err);
    }
  };

  reactToMessage = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const message = await chatService.reactToMessage(req.params.messageId as string, new Types.ObjectId(userId), req.body.emoji);
      res.status(200).json({
        status: 'success',
        data: message,
      });
    } catch (err) {
      logger.error('Error in reactToMessage:', err);
      next(err);
    }
  };

  markMessageAsSeen = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const message = await chatService.markMessageAsSeen(req.params.messageId as string, new Types.ObjectId(userId));
      res.status(200).json({
        status: 'success',
        data: message,
      });
    } catch (err) {
      logger.error('Error in markMessageAsSeen:', err);
      next(err);
    }
  };

  markChatAsSeen = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      await chatService.markChatAsSeen(req.params.chatId as string, new Types.ObjectId(userId));
      res.status(200).json({
        status: 'success',
        message: 'Chat marked as seen',
      });
    } catch (err) {
      logger.error('Error in markChatAsSeen:', err);
      next(err);
    }
  };

  deleteChat = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      await chatService.deleteChat(req.params.chatId as string, new Types.ObjectId(userId));
      res.status(200).json({
        status: 'success',
        message: 'Chat deleted',
      });
    } catch (err) {
      logger.error('Error in deleteChat:', err);
      next(err);
    }
  };

  getOnlineUsers = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const limit = req.query.limit ? Number(req.query.limit) : 50;
      const users = await chatService.getOnlineUsers(new Types.ObjectId(userId), limit);
      res.status(200).json({
        status: 'success',
        data: users,
      });
    } catch (err) {
      logger.error('Error in getOnlineUsers:', err);
      next(err);
    }
  };
}

export const chatController = new ChatController();
