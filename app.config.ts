import { ConfigContext, ExpoConfig } from "expo/config";

// Extends app.json. The Firebase config files are not committed: on EAS Build
// they are provided by the GOOGLE_SERVICES_JSON / GOOGLE_SERVICE_INFO_PLIST
// file environment variables (paths to the uploaded files); locally they fall
// back to the gitignored copies in the project root.
export default ({ config }: ConfigContext): ExpoConfig =>
  ({
    ...config,
    android: {
      ...config.android,
      googleServicesFile:
        process.env.GOOGLE_SERVICES_JSON ?? "./google-services.json",
    },
    ios: {
      ...config.ios,
      googleServicesFile:
        process.env.GOOGLE_SERVICE_INFO_PLIST ?? "./GoogleService-Info.plist",
    },
  }) as ExpoConfig;
