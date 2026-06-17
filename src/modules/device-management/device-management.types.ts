export interface AddDeviceDTO {
  name: string;
  type: 'mobile' | 'desktop' | 'tablet';
  location?: string;
  deviceId?: string;
  ipAddress?: string;
  userAgent?: string;
}
