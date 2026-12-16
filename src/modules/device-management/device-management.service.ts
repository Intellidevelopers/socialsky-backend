import * as devices from './device-management.repository';

export const getDevices = async (userId: string, sid: string) => ({
  devices: await devices.getDevices(userId, sid),
});

export const logoutDevice = async (userId: string, deviceId: string) => ({
  success: await devices.logoutDevice(userId, deviceId),
});

export const logoutAllDevices = async (userId: string, sid: string) => ({
  success: await devices.logoutAllDevices(userId, sid),
});
