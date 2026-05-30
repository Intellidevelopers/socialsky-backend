import logger from '../logger';

let expo: any;
let Expo: any;

const getExpoInstance = async () => {
  if (expo) return { expo, Expo };
  
  try {
    const sdk = await import('expo-server-sdk');
    Expo = sdk.Expo;
    
    if (!Expo || typeof Expo !== 'function') {
      throw new Error('Expo class not found');
    }
    
    expo = new Expo({
      accessToken: process.env.EXPO_ACCESS_TOKEN,
    });
    
    logger.info('Expo SDK initialized');
    return { expo, Expo };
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
      
      const { expo, Expo } = await getExpoInstance();

      // Static method on Expo class
      if (!Expo.isExpoPushToken(pushToken)) {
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

      setImmediate(async () => {
        try {
          const receipts = await expo.getPushNotificationReceiptsAsync(receiptIds);
          logger.info('[PUSH] Receipts:', JSON.stringify(receipts));

          Object.entries(receipts).forEach(([id, receipt]: any) => {
            if (receipt.status === 'error') {
              logger.error(`[PUSH] Receipt error: ${receipt.details?.error}`);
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