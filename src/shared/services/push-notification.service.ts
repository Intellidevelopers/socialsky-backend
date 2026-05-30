import logger from '../logger';

let expo: any;

const getExpoInstance = async () => {
  if (expo) return expo;
  
  try {
    // Standard import for expo-server-sdk
    const { Expo } = await import('expo-server-sdk');
    
    if (!Expo || typeof Expo !== 'function') {
      throw new Error('Expo class not found in expo-server-sdk');
    }
    
    expo = new Expo({
      accessToken: process.env.EXPO_ACCESS_TOKEN, // Optional but recommended
    });
    
    logger.info('Expo SDK initialized');
    return expo;
  } catch (error) {
    logger.error('Failed to initialize Expo SDK:', error);
    throw error;
  }
};

export class PushNotificationService {
  static async sendPushNotification(
    pushToken: string,
    title: string,
    body: string,
    data?: object
  ): Promise<void> {
    try {
      logger.info(`[PUSH] Sending to: ${pushToken}`);
      
      const expo = await getExpoInstance();

      // Validate token format
      if (!expo.isExpoPushToken(pushToken)) {
        logger.error(`[PUSH] Invalid token: ${pushToken}`);
        return;
      }

      const messages = [
        {
          to: pushToken,
          sound: 'default' as const,
          title,
          body,
          data: data ?? {},
          priority: 'high' as const,
          channelId: 'default',
        },
      ];

      logger.info('[PUSH] Sending message...');
      const tickets = await expo.sendPushNotificationsAsync(messages);
      logger.info('[PUSH] Tickets:', JSON.stringify(tickets));

      // Extract successful receipt IDs
      const receiptIds = tickets
        .filter((t: any) => t.status === 'ok' && t.id)
        .map((t: any) => t.id);

      if (receiptIds.length === 0) {
        tickets.forEach((t: any) => {
          if (t.status === 'error') {
            logger.error(`[PUSH] Ticket error: ${t.details?.error}`);
          }
        });
        return;
      }

      // Check receipts asynchronously (don't block)
      setImmediate(async () => {
        try {
          const receipts = await expo.getPushNotificationReceiptsAsync(receiptIds);
          logger.info('[PUSH] Receipts:', JSON.stringify(receipts));

          Object.entries(receipts).forEach(([id, receipt]: any) => {
            if (receipt.status === 'error') {
              logger.error(`[PUSH] Receipt error for ${id}: ${receipt.details?.error}`);
            }
          });
        } catch (err) {
          logger.error('[PUSH] Error checking receipts:', err);
        }
      });
    } catch (error) {
      logger.error('[PUSH] Fatal error:', error);
    }
  }
}