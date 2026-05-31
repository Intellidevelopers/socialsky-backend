import logger from '../logger';

// Initialize Expo once at module load
const { Expo } = require('expo-server-sdk');

const expo = new Expo({
  accessToken: process.env.EXPO_ACCESS_TOKEN || undefined,
});

interface PushPayload {
  [key: string]: any;
}

/**
 * Send push notification(s) via Expo
 * @param pushTokens - Single token or array of tokens
 * @param title - Notification title
 * @param body - Notification body
 * @param data - Optional payload data
 */
export const sendPushNotification = async (
  pushTokens: string | string[],
  title: string,
  body: string,
  data: PushPayload = {}
): Promise<void> => {
  try {
    // Normalize to array and filter out nulls/undefined
    const tokens = (Array.isArray(pushTokens) ? pushTokens : [pushTokens]).filter(t => !!t && typeof t === 'string');

    // Filter valid tokens
    const validMessages = tokens
      .filter((token) => {
        try {
          const isValid = Expo.isExpoPushToken(token);
          if (!isValid) {
            logger.warn(`Invalid Expo push token: ${token}`);
          }
          return isValid;
        } catch (e) {
          logger.error(`Error validating push token ${token}:`, e);
          return false;
        }
      })
      .map((token) => ({
        to: token,
        sound: 'default',
        title,
        body,
        data,
        priority: 'high',
        channelId: 'default', // Android
      }));

    if (!validMessages.length) {
      logger.warn('[PUSH] No valid tokens to send');
      return;
    }

    logger.info(`[PUSH] Sending to ${validMessages.length} device(s)...`);

    // Chunk and send
    const chunks = expo.chunkPushNotifications(validMessages);

    for (const chunk of chunks) {
      try {
        const tickets = await expo.sendPushNotificationsAsync(chunk);
        logger.info('[PUSH] Chunk sent. Tickets:', JSON.stringify(tickets));

        // Log any immediate errors
        tickets.forEach((ticket: any) => {
          if (ticket.status === 'error') {
            logger.error(
              `[PUSH] Ticket error: ${ticket.details?.error || ticket.message}`
            );
          }
        });
      } catch (chunkError: any) {
        logger.error('[PUSH] Chunk send error:', chunkError.message);
      }
    }
  } catch (error: any) {
    logger.error('[PUSH] Fatal error:', error.message || error);
  }
};

/**
 * Alternative: Send to multiple tokens with detailed logging
 */
export class PushNotificationService {
  static async send(
    pushTokens: string | string[],
    title: string,
    body: string,
    data: PushPayload = {}
  ): Promise<void> {
    await sendPushNotification(pushTokens, title, body, data);
  }
}