import { Types } from 'mongoose';

export interface SendMessageDto {
  chatId?: string; // If null, create new chat with recipientId
  recipientId?: string;
  text?: string;
  replyToId?: string;
  forwardFromMessageId?: string;
  tempId?: string;
  metadata?: {
    shareType: 'post' | 'reel' | 'profile' | 'story';
    shareTargetId: string;
    storyAction?: 'reply' | 'like';
    storyPreviewUrl?: string;
  } | string;
}

export interface ChatQueryDto {
  page?: number;
  limit?: number;
  cursor?: string;
}

export interface MessageQueryDto {
  page?: number;
  limit?: number;
  cursor?: string;
}

export interface ReactToMessageDto {
  emoji: string;
}
