import { redisClient } from '../../config/redis';
import logger from '../logger';

export class OTPService {
  private static readonly OTP_EXPIRY = 600; // 10 minutes

  /**
   * Generate a 6-digit OTP
   */
  static generateOTP(): string {
    return Math.floor(100000 + Math.random() * 900000).toString();
  }

  /**
   * Store OTP in Redis
   */
  static async storeOTP(email: string, otp: string, type: 'auth' | 'password' | '2fa-email' = 'auth'): Promise<void> {
    try {
      await redisClient.set(`otp:${type}:${email}`, otp, {
        EX: this.OTP_EXPIRY,
      });
    } catch (error) {
      logger.error(`Error storing ${type} OTP in Redis:`, error);
      throw new Error('Could not store OTP');
    }
  }

  /**
   * Verify OTP from Redis
   */
  static async verifyOTP(
    email: string,
    otp: string,
    type: 'auth' | 'password' | '2fa-email' = 'auth',
    deleteAfter: boolean = true
  ): Promise<boolean> {
    try {
      const storedOTP = await redisClient.get(`otp:${type}:${email}`);
      if (storedOTP === otp) {
        if (deleteAfter) {
          await redisClient.del(`otp:${type}:${email}`);
        }
        return true;
      }
      return false;
    } catch (error) {
      logger.error(`Error verifying ${type} OTP in Redis:`, error);
      throw new Error('Could not verify OTP');
    }
  }
}
