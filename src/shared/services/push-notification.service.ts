import logger from '../logger';

let Expo: any;
let expo: any;

/**
 * Dynamically import Expo SDK to handle ESM/CJS compatibility
 */
const getExpoInstance = async () => {
  if (!expo) {
    const sdk = await import('expo-server-sdk');
    // Handle both default and named exports
    Expo = sdk.Expo || (sdk as any).default?.Expo;
    if (!Expo && (sdk as any).default) {
      Expo = (sdk as any).default.Expo;
    }
    expo = new Expo();
  }
  return { expo, Expo };
};

export class PushNotificationService {
  /**
   * Send a push notification to a specific user
   */
  static async sendPushNotification(pushToken: string, title: string, body: string, data?: object): Promise<void> {
    try {
      const { expo, Expo } = await getExpoInstance();

      if (!Expo.isExpoPushToken(pushToken)) {
        logger.error(`Push token ${pushToken} is not a valid Expo push token`);
        return;
      }

      const messages = [
        {
          to: pushToken,
          sound: 'default' as const,
          title,
          body,
          data,
        },
      ];

      const chunks = expo.chunkPushNotifications(messages);
      for (const chunk of chunks) {
        const ticketChunk = await expo.sendPushNotificationsAsync(chunk);
        logger.info('Push notification sent successfully', ticketChunk);
      }
    } catch (error) {
      logger.error('Error sending push notification:', error);
    }
  }
}
