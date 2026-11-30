export type PushPlatform = "ios" | "android";

export interface RegisterPushDeviceDto {
  platform: PushPlatform;
  /** Expo push token, e.g. `ExpoPushToken[xxxx]`. Native APNs/FCM tokens are rejected. */
  token: string;
}

export interface PushDeviceResponseDto {
  installationId: string;
  platform: PushPlatform;
  registeredAt: string;
}
