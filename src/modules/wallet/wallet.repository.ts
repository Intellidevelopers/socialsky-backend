import { ClientSession, Types } from 'mongoose';
import { Wallet, WalletTransaction } from './wallet.schema';
import { WalletTransactionType } from './wallet.interface';

export class WalletRepository {
  async getOrCreate(user: Types.ObjectId, session?: ClientSession) {
    let wallet = await Wallet.findOne({ user }).session(session || null).exec();
    if (!wallet) {
      wallet = await Wallet.create([{ user, balance: 0, totalSpent: 0, totalEarned: 0 }], { session }).then((items) => items[0]);
    }
    if (!wallet) {
      throw new Error('Unable to initialize wallet');
    }
    return wallet;
  }

  async adjustBalance(
    user: Types.ObjectId,
    amount: number,
    type: WalletTransactionType,
    reference: string,
    metadata: Record<string, unknown>,
    session?: ClientSession
  ) {
    const wallet = await this.getOrCreate(user, session);
    const balanceBefore = wallet.balance;
    const balanceAfter = balanceBefore + amount;
    if (balanceAfter < 0) throw new Error('Insufficient wallet balance');

    wallet.balance = balanceAfter;
    if (type === 'gift_sent') wallet.totalSpent += Math.abs(amount);
    if (type === 'gift_received' || type === 'reward') wallet.totalEarned += amount;
    await wallet.save({ session });

    await WalletTransaction.create(
      [{ user, type, amount, balanceBefore, balanceAfter, reference, metadata }],
      { session }
    );

    return wallet;
  }

  async getWallet(user: Types.ObjectId) {
    return this.getOrCreate(user);
  }
}

export const walletRepository = new WalletRepository();
