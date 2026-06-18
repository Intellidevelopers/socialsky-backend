import { redisClient } from '../../config/redis';
import logger from '../logger';

// In-memory storage for OTP when Redis fails
interface OTPData {
  otp: string;
  expiresAt: number;
}
const inMemoryOTP = new Map<string, OTPData>();
const OTP_EXPIRY = 600; // 10 minutes

export class OTPService {
  /**
   * Generate a 6-digit OTP
   */
  static generateOTP(): string {
    return Math.floor(100000 + Math.random() * 900000).toString();
  }

  /**
   * Store OTP - use Redis if available, else in-memory
   */
  static async storeOTP(email: string, otp: string, type: 'auth' | 'password' | '2fa-email' | 'login-2fa' = 'auth'): Promise<void> {
    const key = `otp:${type}:${email}`;
    const expiresAt = Date.now() + OTP_EXPIRY * 1000;

    if (redisClient.isOpen) {
      try {
        await redisClient.set(key, otp, { EX: OTP_EXPIRY });
        return;
      } catch (error) {
        logger.warn(`Error storing ${type} OTP in Redis, falling back to in-memory:`, error);
      }
    }

    // Fallback to in-memory
    inMemoryOTP.set(key, { otp, expiresAt });
  }

  /**
   * Verify OTP - use Redis if available, else in-memory
   */
  static async verifyOTP(
    email: string,
    otp: string,
    type: 'auth' | 'password' | '2fa-email' | 'login-2fa' = 'auth',
    deleteAfter: boolean = true
  ): Promise<boolean> {
    const key = `otp:${type}:${email}`;
    const now = Date.now();

    // Try Redis first
    if (redisClient.isOpen) {
      try {
        const storedOTP = await redisClient.get(key);
        if (storedOTP === otp) {
          if (deleteAfter) {
            await redisClient.del(key);
          }
          return true;
        }
        // If not found in Redis, check in-memory as backup
      } catch (error) {
        logger.warn(`Error verifying ${type} OTP in Redis, falling back to in-memory:`, error);
      }
    }

    // Check in-memory storage
    const inMemoryData = inMemoryOTP.get(key);
    if (inMemoryData) {
      // Check if expired
      if (inMemoryData.expiresAt > now && inMemoryData.otp === otp) {
        if (deleteAfter) {
          inMemoryOTP.delete(key);
        }
        return true;
      }
      // Clean up expired entries
      if (inMemoryData.expiresAt <= now) {
        inMemoryOTP.delete(key);
      }
    }

    return false;
  }
}
