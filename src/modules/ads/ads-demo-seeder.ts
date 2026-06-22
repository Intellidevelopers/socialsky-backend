import mongoose from 'mongoose';
import { User } from '../auth/auth.schema';
import { AdvertiserAccount } from './advertiser/advertiser.schema';
import { AdvertiserWallet } from './wallet/wallet.schema';
import { AdCampaign, AdGroup, AdCreative } from './campaigns/campaigns.schema';
import { Types } from 'mongoose';
import bcrypt from 'bcrypt';

export const seedDemoData = async () => {
  console.log('Seeding demo ads data...');

  try {
    // 1. Create a test user
    const testUserId = new Types.ObjectId('66c000000000000000000001');
    
    const existingUser = await User.findById(testUserId);
    if (!existingUser) {
      await User.create({
        _id: testUserId,
        email: 'demo@socialsky.com',
        password: await bcrypt.hash('password123', 10),
        fullName: 'Demo Advertiser',
        username: 'demo_advertiser',
        isEmailVerified: true,
      });
      console.log('✅ Demo user created');
    }

    // 2. Create advertiser account
    const advertiserId = new Types.ObjectId('66c000000000000000000002');
    const existingAdvertiser = await AdvertiserAccount.findById(advertiserId);
    if (!existingAdvertiser) {
      await AdvertiserAccount.create({
        _id: advertiserId,
        userId: testUserId,
        businessName: 'Demo Business Inc',
        businessEmail: 'advertising@demo.com',
        businessCategory: 'Technology',
        websiteUrl: 'https://demo.com',
        country: 'Nigeria',
        verificationStatus: 'approved',
        status: 'active',
      });
      console.log('✅ Advertiser account created');
    }

    // 3. Create wallet and fund it
    const walletId = new Types.ObjectId('66c000000000000000000003');
    const existingWallet = await AdvertiserWallet.findById(walletId);
    if (!existingWallet) {
      await AdvertiserWallet.create({
        _id: walletId,
        advertiserId: advertiserId,
        currency: 'NGN',
        balance: 100000,
        totalFunded: 100000,
        totalSpent: 0,
        status: 'active',
      });
      console.log('✅ Wallet created and funded with ₦100,000');
    }

    // 4. Create ad campaign
    const campaignId = new Types.ObjectId('66c000000000000000000004');
    const existingCampaign = await AdCampaign.findById(campaignId);
    if (!existingCampaign) {
      await AdCampaign.create({
        _id: campaignId,
        advertiserId: advertiserId,
        name: 'Summer Promotion Campaign',
        objective: 'reach',
        budgetType: 'lifetime',
        totalBudget: 50000,
        dailyBudget: 5000,
        spentAmount: 0,
        startDate: new Date(),
        endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days from now
        status: 'active',
        reviewStatus: 'approved',
        createdBy: testUserId,
      });
      console.log('✅ Campaign created');
    }

    // 5. Create ad group
    const adGroupId = new Types.ObjectId('66c000000000000000000005');
    const existingAdGroup = await AdGroup.findById(adGroupId);
    if (!existingAdGroup) {
      await AdGroup.create({
        _id: adGroupId,
        campaignId: campaignId,
        advertiserId: advertiserId,
        name: 'Feed & Reel Ads',
        placements: ['feed', 'reel'],
        status: 'active',
        targeting: {
          countries: ['Nigeria'],
          ageMin: 18,
          ageMax: 45,
        },
        budgetType: 'daily',
        dailyBudget: 5000,
        bidStrategy: 'auto_cpm',
        billingEvent: 'impression',
        pacing: 'standard',
        startDate: new Date(),
        spentAmount: 0,
      });
      console.log('✅ Ad group created');
    }

    // 6. Create feed ad creative
    const feedCreativeId = new Types.ObjectId('66c000000000000000000006');
    const existingFeedCreative = await AdCreative.findById(feedCreativeId);
    if (!existingFeedCreative) {
      await AdCreative.create({
        _id: feedCreativeId,
        advertiserId: advertiserId,
        campaignId: campaignId,
        adGroupId: adGroupId,
        creativeType: 'image',
        placementType: 'feed',
        mediaUrl: 'https://picsum.photos/800/600',
        caption: 'Check out our amazing summer sale! Get 50% off all products.',
        headline: 'Summer Sale 2024',
        ctaLabel: 'Shop Now',
        destinationUrl: 'https://demo.com/sale',
        moderationStatus: 'approved',
        status: 'active',
      });
      console.log('✅ Feed ad creative created');
    }

    // 7. Create reel ad creative
    const reelCreativeId = new Types.ObjectId('66c000000000000000000007');
    const existingReelCreative = await AdCreative.findById(reelCreativeId);
    if (!existingReelCreative) {
      await AdCreative.create({
        _id: reelCreativeId,
        advertiserId: advertiserId,
        campaignId: campaignId,
        adGroupId: adGroupId,
        creativeType: 'video',
        placementType: 'reel',
        mediaUrl: 'https://sample-videos.com/video123/mp4/720/big_buck_bunny_720p_1mb.mp4',
        thumbnailUrl: 'https://picsum.photos/360/640',
        caption: 'Watch our new product in action!',
        headline: 'New Product Launch',
        ctaLabel: 'Learn More',
        destinationUrl: 'https://demo.com/product',
        durationSec: 30,
        aspectRatio: '9:16',
        moderationStatus: 'approved',
        status: 'active',
      });
      console.log('✅ Reel ad creative created');
    }

    console.log('\n🎉 Demo data seeding complete!');
    console.log('\n📋 Test credentials:');
    console.log('   Email: demo@socialsky.com');
    console.log('   Password: password123');
    console.log('\n🔑 Test user ID:', testUserId);
    console.log('\n💡 Use these in Postman with x-test-mode header set to "true" for easy testing!');
  } catch (error) {
    console.error('❌ Error seeding demo data:', error);
  }
};
