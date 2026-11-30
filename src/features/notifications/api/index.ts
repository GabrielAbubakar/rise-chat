import { apiClient } from "@/services/api/client";
import { PushDeviceResponseDto, RegisterPushDeviceDto } from "../types";

export const pushDevicesApi = {
  /** Register or rotate this installation's Expo push token (idempotent). */
  register: async (
    installationId: string,
    data: RegisterPushDeviceDto,
  ): Promise<PushDeviceResponseDto> => {
    const response = await apiClient.put<PushDeviceResponseDto>(
      `/me/push-devices/${installationId}`,
      data,
    );
    return response.data;
  },

  /** Unregister this installation from the current login (idempotent). */
  unregister: async (installationId: string): Promise<void> => {
    await apiClient.delete(`/me/push-devices/${installationId}`);
  },
};
