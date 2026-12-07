import {
  describeError,
  identify,
  OtpFailureReason,
  track,
} from "@/core/analytics";
import { tokenStorage } from "@/services/api/token";
import { showApiErrorToast } from "@/shared/utils";
import { useAuthStore } from "@/store/useAuthStore";
import { useEffect, useState } from "react";
import { queryClient } from "@/core/queryClient";
import { profileKeys } from "@/features/settings/hooks/useProfile";
import { useResendOtp, useVerifyOtp } from "./useAuth";
import { useTimer } from "./useTimer";

/** Bounded reason for a rejected or unavailable verification. Never the code. */
function otpFailureReason(error: unknown): OtpFailureReason {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  if (typeof status !== "number") return "network";
  if (status === 429) return "rate_limited";
  if (status === 410) return "expired";
  if (status >= 400 && status < 500) return "invalid_code";
  return "unknown";
}

export function useOtpStep(
  challengeId: string,
  initialResendSeconds: number,
  onSuccess: (hasProfile: boolean) => void,
  onChallengeIdChanged?: (newChallengeId: string) => void,
  initialCodeLength: number = 4,
  onCodeLengthChanged?: (newLength: number) => void,
) {
  const [currentChallengeId, setCurrentChallengeId] = useState(challengeId);
  const [codeLength, setCodeLength] = useState(initialCodeLength);
  const [verificationCode, setVerificationCode] = useState("");
  const [otpError, setOtpError] = useState(false);

  const [prevChallengeId, setPrevChallengeId] = useState(challengeId);

  if (challengeId !== prevChallengeId) {
    setPrevChallengeId(challengeId);
    setCurrentChallengeId(challengeId);
  }
  const setAuthenticated = useAuthStore((state) => state.setAuthenticated);

  const { timeLeft, isActive, startTimer } = useTimer(initialResendSeconds);

  useEffect(() => {
    startTimer(initialResendSeconds);
  }, [initialResendSeconds, startTimer]);

  const { mutate: verifyOtp, isPending: isVerifyingOtp } = useVerifyOtp({
    onSuccess: async (data) => {
      setOtpError(false);
      await tokenStorage.setTokens(data.accessToken, data.refreshToken);
      
      // Update React Query cache directly
      queryClient.setQueryData(profileKeys.me(), data.user);
      
      // Mark as authenticated in Zustand
      setAuthenticated(true);

      const hasProfile = Boolean(data.user.displayName && data.user.avatarUrl);

      // The verify response does not say whether the account is new, so no
      // signup_completed is inferred here (see the tracking plan).
      identify(data.user.id);
      track("login_completed", {
        profile_complete: Boolean(
          data.user.profileComplete || data.user.displayName,
        ),
      });
      onSuccess(hasProfile);
    },
    onError: (error) => {
      setOtpError(true);
      track("otp_verification_failed", {
        reason: otpFailureReason(error),
        error_code: describeError(error).error_code,
      });
      showApiErrorToast(
        error,
        "The OTP code you entered is incorrect.",
        "Verification Failed",
      );
    },
  });

  const { mutate: resendOtp, isPending: isResendingOtp } = useResendOtp({
    onSuccess: (data) => {
      track("otp_requested", { is_resend: true });
      startTimer(data.resendInSeconds);
      setOtpError(false);
      setVerificationCode("");
      setCurrentChallengeId(data.challengeId);
      if (data.codeLength) {
        setCodeLength(data.codeLength);
        if (onCodeLengthChanged) onCodeLengthChanged(data.codeLength);
      }
      if (onChallengeIdChanged) onChallengeIdChanged(data.challengeId);
    },
    onError: (error) => {
      showApiErrorToast(
        error,
        "An error occurred while trying to resend the code.",
        "Failed to Resend",
      );
    },
  });

  const handleVerify = () => {
    if (verificationCode.length >= codeLength) {
      verifyOtp({ challengeId: currentChallengeId, code: verificationCode });
    }
  };

  const handleResend = () => {
    if (!isActive && currentChallengeId) {
      resendOtp({ challengeId: currentChallengeId });
    }
  };

  const handleSetVerificationCode = (code: string) => {
    setVerificationCode(code);
    if (otpError && code.length > 0) {
      setOtpError(false);
    }
  };

  return {
    verificationCode,
    setVerificationCode: handleSetVerificationCode,
    isVerifyingOtp,
    isResendingOtp,
    otpError,
    timeLeft,
    isActive,
    codeLength,
    handleVerify,
    handleResend,
  };
}
