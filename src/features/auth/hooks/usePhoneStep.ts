import { useState } from "react";
import { useRequestOtp } from "./useAuth";

import { track } from "@/core/analytics";
import { showApiErrorToast } from "@/shared/utils";

export function usePhoneStep(
  onSuccess: (
    challengeId: string,
    resendInSeconds: number,
    phoneNumber: string,
    codeLength: number,
  ) => void,
) {
  const [phoneNumber, setPhoneNumber] = useState("");
  const [fullPhoneNumber, setFullPhoneNumber] = useState("");
  const [isValidPhone, setIsValidPhone] = useState(false);

  const { mutate: requestOtp, isPending: isRequestingOtp } = useRequestOtp({
    onSuccess: (data) => {
      // The challenge API accepted the request; this does not mean an SMS
      // was delivered.
      track("otp_requested", { is_resend: false });
      onSuccess(
        data.challengeId,
        data.resendInSeconds,
        fullPhoneNumber,
        data.codeLength || 4,
      );
    },
    onError: (error) => {
      showApiErrorToast(
        error,
        "Could not send verification code. Please check your number.",
        "Request Failed",
      );
    },
  });

  const handleNext = () => {
    if (isValidPhone) {
      // Backend expects the formatted E.164 phone number
      requestOtp({ phoneNumber: fullPhoneNumber });
    }
  };

  return {
    phoneNumber,
    setPhoneNumber,
    fullPhoneNumber,
    setFullPhoneNumber,
    isValidPhone,
    setIsValidPhone,
    isRequestingOtp,
    handleNext,
  };
}
