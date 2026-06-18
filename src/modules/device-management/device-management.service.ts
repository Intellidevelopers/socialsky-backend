import * as DeviceManagementRepository from './device-management.repository';
import { AddDeviceDTO } from './device-management.types';

export const getDevices = async (userId: string) => {
  const devices = await DeviceManagementRepository.getDevices(userId);
  // Ensure latest device is marked as current if none are
  if (devices.length > 0) {
    const hasCurrent = devices.some(d => d.isCurrent);
    if (!hasCurrent) {
      devices[0].isCurrent = true;
    }
  }
  return { devices };
};

export const logoutDevice = async (userId: string, deviceId: string) => {
  const success = await DeviceManagementRepository.logoutDevice(userId, deviceId);
  return { success };
};

export const logoutAllDevices = async (userId: string, excludeCurrent: boolean = true) => {
  const success = await DeviceManagementRepository.logoutAllDevices(userId, excludeCurrent ? undefined : undefined);
  return { success };
};

export const addDevice = async (userId: string, deviceData: AddDeviceDTO) => {
  const device = await DeviceManagementRepository.addDevice(userId, { 
    ...deviceData, 
    isCurrent: true, 
    lastActive: new Date() 
  });
  return { device };
};
