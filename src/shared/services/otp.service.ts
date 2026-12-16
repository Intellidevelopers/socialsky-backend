import { createHmac, randomInt } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';
import { env } from '../../config/env';
import { RateLimitError } from '../errors/app-error';

type OtpType = 'auth' | 'password' | '2fa-email' | 'login-2fa' | 'activation';
const OtpSchema = new Schema({
  email: { type: String, required: true, lowercase: true, trim: true },
  type: { type: String, required: true },
  digest: { type: String, required: true },
  attempts: { type: Number, required: true },
  expiresAt: { type: Date, required: true },
  issuedAt: { type: Date, required: true },
}, { timestamps: true });

OtpSchema.index({ email: 1, type: 1 }, { unique: true });
OtpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const Otp = mongoose.model('Otp', OtpSchema);
const digest = (email: string, type: OtpType, otp: string, binding: string) =>
  createHmac('sha256', env.JWT.SECRET).update(JSON.stringify(['otp', email, type, binding, otp])).digest('hex');

export class OTPService {
  static generateOTP() {
    return randomInt(100000, 1000000).toString();
  }

  static async storeOTP(email: string, otp: string, type: OtpType = 'auth', binding = '') {
    const now = Date.now();
    email = email.toLowerCase().trim();
    try {
      // Keep the existing unique email + purpose index as the concurrent issuance fence.
      await Otp.updateOne(
        { email, type, $or: [{ issuedAt: { $exists: false } }, { issuedAt: { $lte: new Date(now - 30_000) } }] },
        { $set: { email, type, digest: digest(email, type, otp, binding), attempts: 0,
          issuedAt: new Date(now), expiresAt: new Date(now + 600_000) } },
        { upsert: true }
      );
    } catch (error: any) {
      if (error?.code === 11000) throw new RateLimitError('Wait 30 seconds before requesting another code');
      throw error;
    }
  }

  static async verifyOTP(email: string, otp: string, type: OtpType = 'auth', binding = '') {
    if (typeof otp !== 'string' || !/^\d{6}$/.test(otp)) return false;
    email = email.toLowerCase().trim();
    const filter = { email, type, expiresAt: { $gt: new Date() }, attempts: { $lt: 5 } };
    const value = digest(email, type, otp, binding);
    // Consume in a single write. A successful code can never be reused by a parallel request.
    const used = await Otp.findOneAndDelete({ ...filter, digest: value });
    if (used) return true;
    await Otp.updateOne({ ...filter, digest: { $ne: value } }, { $inc: { attempts: 1 } });
    return false;
  }
}
