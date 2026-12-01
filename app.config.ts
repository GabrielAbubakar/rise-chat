import { ConfigContext, ExpoConfig } from "expo/config";

// Extends app.json. google-services.json is not committed: on EAS Build it is
// provided by the GOOGLE_SERVICES_JSON file environment variable (a path to the
// uploaded file); locally it falls back to the gitignored copy in the root.
export default ({ config }: ConfigContext): ExpoConfig =>
  ({
    ...config,
    android: {
      ...config.android,
      googleServicesFile:
        process.env.GOOGLE_SERVICES_JSON ?? "./google-services.json",
    },
  }) as ExpoConfig;
