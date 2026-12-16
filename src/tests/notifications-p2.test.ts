import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import mongoose, { Types } from 'mongoose';
import jwt from 'jsonwebtoken';
import app from '../app';
import { env } from '../config/env';
import { User } from '../modules/auth/auth.schema';
import { Chat, Message } from '../modules/chat/chat.schema';
import { Follow } from '../modules/follow/follow.schema';
import { Story } from '../modules/story/story.schema';
import { Notification } from '../modules/notifications/notifications.schema';
import { notificationService } from '../modules/notifications/notifications.service';
import { SocketService } from '../shared/services/socket.service';
import { sendPushNotification } from '../shared/services/push-notification.service';
import { queueService } from '../shared/queues/queue.service';
import { jobService } from '../jobs/services/job.service';
import { JOB_TYPES } from '../jobs/constants/job-types';
import { JobModel } from '../jobs/models/job.model';
import { pushProvider, handleSendPushNotification } from '../jobs/handlers/notification.handlers';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
test('social notification preferences on a disposable replica', {
  skip: !uri && !process.env.CI && 'Requires a disposable local replica set',
}, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/.test(uri));
  const dbName = 'test_notifs_' + new Types.ObjectId();
  await mongoose.connect(uri, { dbName });
  const server = app.listen(0,'127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await once(server,'listening');
  await Promise.all([User.init(), Notification.init(), JobModel.init()]);
  const recipient = new Types.ObjectId(), sender = new Types.ObjectId();
  const pushToken = 'ExpoPushToken[fixture]';
  await User.collection.insertMany([recipient, sender].map((id, i) => ({
    _id: id, username: 'test_' + id, email: id + '@example.test', isEmailVerified: true,
    devices: [{_id:id,isActivated:true}], tokenVersion:1, blockedUsers:[],
    pushToken: i ? 'ExpoPushToken[other]' : pushToken,
  })));
  const token = jwt.sign({id:String(recipient),sid:String(recipient),tokenVersion:1}, env.JWT.SECRET,{expiresIn:'5m'});
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/v1/settings/notifications-settings';
  const settings = async (payload?:object, status=200) => {
    const response = await fetch(url, { method:payload?'PATCH':'GET',body:JSON.stringify(payload),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},signal:AbortSignal.timeout(8000) });
    assert.equal(response.status,status);
    return (await response.json() as any).data?.settings;
  };
  const alert = { title:'fixture',body:'fixture',pushTokens:[pushToken] };
  const data = (type:string) => ({ type, recipientId:String(recipient), senderId:String(sender) });
  const socket = t.mock.method(SocketService,'emitToUser',async () => {});
  const provider = await pushProvider.get();
  const pushes = t.mock.method(provider, 'sendPushNotificationsAsync', async () => [{ status:'ok',id:'fixture' }]);
  const enqueues = t.mock.method(queueService,'enqueuePushNotification');
  const context = { workerId:'fixture',heartbeat:async () => {} };
  const type = JOB_TYPES.SEND_PUSH_NOTIFICATION;
  const dispatch = async (heartbeat = context.heartbeat) => {
    const job = await jobService.claimNextJob({workerId:'fixture',leaseMs:60000,types:[type]});
    assert.ok(job);
    await handleSendPushNotification(job.toObject(),{ ...context, heartbeat });
    await jobService.completeJob(job._id,'fixture');
    return (await JobModel.findById(job._id))?.metadata?.outcome;
  };
  await t.test('existing clients get defaults and malformed or unrecognized patches cannot alter settings', async () => {
    const initial = await settings();
    assert.equal(initial.directMessages, true);
    assert.equal(initial.creatorUpdates, true);
    await settings({ pauseAll: 'false' }, 400);
    await settings({ likes: false, pushToken: 'ignored' }, 400);
    await settings({}, 400);
    assert.deepEqual(await settings(), initial);
  });
  await t.test('an opted-out social action creates no activity, push jobs, or socket events', async () => {
    await settings({likes:false, comments:false, newFollowers:false, mentions:false, directMessages:false});
    for (const type of ['like_post','like_comment','like_reply','comment','reply','follow','mention','mention_post',
      'mention_story','mention_reel','mention_comment'] as const) {
      await notificationService.createNotification({recipient, sender, type});
    }
    await Promise.all(enqueues.mock.calls.map(call=>call.result));
    for (const type of ['chat_message','share','story_like','story_reply']) {
      await sendPushNotification(pushToken,alert.title,alert.body,data(type));
    }
    const counts = [await Notification.countDocuments(), socket.mock.callCount(), await JobModel.countDocuments({type})];
    t.diagnostic(JSON.stringify({ activity:counts[0],socket:counts[1],jobs:counts[2] }));
    assert.deepEqual(counts,[0,0,0]);
  });
  await t.test('queued alerts honor subsequent opt-out',async () => {
    await JobModel.deleteMany({});
    await settings({likes:true});
    await queueService.enqueuePushNotification({...alert,data:data('like_post')});
    await settings({likes:false});
    const outcome = await dispatch();
    t.diagnostic('provider calls after opt-out=' + pushes.mock.callCount());
    assert.equal(pushes.mock.callCount(),0);
    assert.equal(outcome,'suppressed');
  });

  await t.test('all social categories respect pause while account login alerts use their own switch', async () => {
    await settings({ pauseAll:true, likes:true, newFollowers:true, comments:true, directMessages:true, mentions:true });
    for (const kind of ['new_reel', 'new_post', 'live_started', 'profile_view', 'follow', 'bookmark'] as const) {
      await notificationService.createNotification({ recipient, sender, type:kind });
    }
    for (const kind of ['welcome', 'share', 'chat_message', 'story_reply', 'story_like']) {
      await sendPushNotification(pushToken, 'test','test',data(kind));
    }
    const pending = () => JobModel.countDocuments({ type, status:'pending' });
    assert.equal(await pending(),0);
    assert.equal(await Notification.countDocuments(),0);
    const login = () => sendPushNotification(pushToken, 'test','test',{type:'login',recipientId:String(recipient)});
    await login();
    await dispatch();
    assert.equal(pushes.mock.callCount(),1);
    await login();
    await User.updateOne({_id:recipient},{ $set:{'passwordSecurity.securityEmails.loginAlerts':false} });
    assert.equal(await dispatch(),'suppressed');
    await login();
    assert.equal(await pending(),0);
    assert.equal(pushes.mock.callCount(),1);
  });

  await t.test('allowed activity is delivered once, disabled categories and a rotated token stay quiet', async () => {
    await settings({pauseAll:false, bookmarks:false, profileViews:false, creatorUpdates:false});
    for (const kind of ['new_reel', 'new_post', 'live_started', 'profile_view', 'bookmark'] as const) {
      await notificationService.createNotification({ recipient, sender, type:kind });
    }
    assert.equal(await Notification.countDocuments(),0);
    assert.equal(socket.mock.callCount(),0);
    for (let i=0; i<2; i++) await notificationService.createNotification({recipient,sender,type:'follow'});
    await Promise.all(enqueues.mock.calls.map(call=>call.result));
    assert.equal(await Notification.countDocuments(),1);
    assert.equal(socket.mock.callCount(),1);
    await dispatch();
    assert.equal(pushes.mock.callCount(),2);
    await queueService.enqueuePushNotification({...alert,data:data('comment')});
    await User.updateOne({_id:recipient},{pushToken:null});
    assert.equal(await dispatch(),'suppressed');
    assert.equal(pushes.mock.callCount(),2);
    await User.updateOne({_id:recipient},{pushToken});
  });

  await t.test('direct push delivery requires current acceptance and a visible message',async () => {
    const chat = await Chat.create({participants:[recipient,sender], requestState:'accepted'});
    const message = await Message.create({chat:chat._id,sender,text:'fixture'});
    const enqueue = () => queueService.enqueuePushNotification({
      ...alert, data:{...data('chat_message'),chatId:String(chat._id),messageId:String(message._id)},
    });
    await enqueue();
    await dispatch();
    assert.equal(pushes.mock.callCount(),3);
    await enqueue();
    await Chat.updateOne({_id:chat._id},{requestState:'pending'});
    assert.equal(await dispatch(),'suppressed');
    await Chat.updateOne({_id:chat._id},{requestState:'accepted'});
    await enqueue();
    await Message.updateOne({_id:message._id},{isDeleted:true});
    assert.equal(await dispatch(),'suppressed');
    assert.equal(pushes.mock.callCount(),3);
  });

  await t.test('story alerts require both the relevant category and the current subscription', async () => {
    const before = pushes.mock.callCount();
    await Follow.create({ follower: recipient, following: sender });
    const story = await Story.create({ user: sender, type: 'text', text: 'fixture', expiresAt: new Date(Date.now()+60000) });
    const queue = (kind: string) => queueService.enqueuePushNotification({
      ...alert, data: { ...data(kind), storyId: String(story._id) },
    });
    const pending = () => JobModel.countDocuments({ type, status: 'pending' });
    await settings({ creatorUpdates: true, directMessages: true, likes: false, comments: false });
    await queue('new_story');
    await queue('story_like');
    await queue('story_reply');
    await queue('unknown');
    assert.equal(await pending(), 0);
    await User.updateOne({ _id: recipient }, { storyNotificationsFrom: [sender] });
    await queue('new_story');
    await dispatch();
    assert.equal(pushes.mock.callCount(), before + 1);
    await queue('new_story');
    await User.updateOne({ _id: recipient }, { storyNotificationsFrom: [] });
    assert.equal(await dispatch(), 'suppressed');
    await User.updateOne({ _id: recipient }, { storyNotificationsFrom: [sender] });
    await queue('new_story');
    assert.equal(await dispatch(async () => {
      await settings({ creatorUpdates: false });
    }), 'suppressed');
    await queue('new_story');
    assert.equal(await pending(), 0);
    assert.equal(pushes.mock.callCount(), before + 1);
  });
});
