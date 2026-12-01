# Analytics tracking plan

The app emits every event below through **Firebase Analytics** (React Native Firebase v27). All tracking code lives in the app: there is no backend analytics code. Reports describe what this app *observed*. They are not complete totals of server activity.

## Setup

| Piece | Where |
|---|---|
| SDK | `@react-native-firebase/app` and `@react-native-firebase/analytics` |
| Config plugins | `app.json`: `@react-native-firebase/app`, `expo-build-properties` with `ios.useFrameworks: "dynamic"` (RNFB v27 fails with `static`) |
| Android config | `google-services.json` (gitignored; on EAS it comes from the `GOOGLE_SERVICES_JSON` file env var) |
| iOS config | `GoogleService-Info.plist` (gitignored; on EAS it comes from the `GOOGLE_SERVICE_INFO_PLIST` file env var). Bundle id `com.gabrielabubakar.risechat`. |
| Native options | `firebase.json` turns off Firebase's automatic screen reporting. The app sends `screen_viewed` itself. |
| Wrapper | `src/core/analytics/`. Feature code calls `track()` and never the SDK directly. |

After changing native config, run `npx expo prebuild --clean` and rebuild the dev client. Analytics does not run in Expo Go.

### Development data stays separate

- Every event carries the default parameters `environment` (`development` / `preview` / `production`), `schema_version` and `source: app`.
- `environment` comes from `EXPO_PUBLIC_APP_ENV`. Each EAS build profile sets it in `eas.json`, and the preview update workflow sets it in `.eas/workflows/publish-update-dev.yml`. Locally it defaults to `development`.
- In the Firebase console, register `environment` as an **event-scoped custom dimension** and filter reports to `environment = production`.
- To turn collection off for a build, set `EXPO_PUBLIC_ANALYTICS_ENABLED=false`.

### Verifying on a device (DebugView)

```sh
# Android
adb shell setprop debug.firebase.analytics.app com.gabrielabubakar.risechat
# iOS: add -FIRDebugEnabled to the scheme's launch arguments in Xcode
```

Open Firebase console → Analytics → DebugView, then use the app.

## Wrapper rules

- **Typed contract.** `AnalyticsEventMap` in `src/core/analytics/events.ts` lists every event and its properties. Anything else does not compile.
- **Runtime allowlist.** `PROPERTY_RULES` drops any key that is not listed, or any value that fails its rule (enum, bounded int, id pattern, `UPPER_SNAKE` error code). No rule exists for message text, search terms, phone numbers, contact lists, OTPs, tokens, filenames or URLs.
- **Never blocks the user.** Every SDK call is wrapped in try/catch. Analytics cannot break login, sending or Retry.
- **Common context.** The wrapper adds `event_id` and `occurred_at` (capture time) to each event, plus `screen_name` from the last `screen_viewed`. Firebase adds `app_version`, `platform`, the session id and its own timestamp. Queued events keep their capture time (SDK policy).
- **Identity.** `identify(user.id)` runs after OTP verification and on launch for a signed-in user. On local logout, `logout_completed` is tracked first, then `resetIdentity()` clears the user id and calls `resetAnalyticsData`.
- **Ownership.** Async events pass `ownerId`, the account that started the work. They are dropped if the identity has since changed, so account A's late events are never relabelled as B.
- **Errors.** `describeError()` maps an error to a bounded `error_code`, an `outcome` and `retryable`. A timeout, an offline request or a 5xx gets `outcome: unknown`. A 4xx gets `rejected`. Raw exception text is never sent.

## Event contract

### Account and conversation

| Event | Trigger | App location | Properties | Repetition |
|---|---|---|---|---|
| `app_opened` | Cold launch, once the app is ready | `useAnalyticsTracking` (root layout) | — | Once per JS process |
| `screen_viewed` | Pathname changes | `useAnalyticsTracking` | `screen_name` (route pattern, e.g. `/chat/[id]`, never ids) | Once per navigation, not per render |
| `otp_requested` | The challenge API accepts the request or a resend | `usePhoneStep`, `useOtpStep` | `is_resend` | Per accepted request |
| `otp_verification_failed` | Verify is rejected or unavailable | `useOtpStep` | `reason`, `error_code` (never the code) | Per failed verify |
| `login_completed` | The verify response establishes a session | `useOtpStep` | `profile_complete` | Per login |
| `logout_completed` | Local sign-out finishes, before the identity reset | `useAuthStore.logout` | — | Per logout |
| `onboarding_started` | The required profile step is shown | `useProfileStep` | — | Per entry into the step |
| `onboarding_completed` | The profile save is confirmed | `useProfileStep` | `has_avatar` (skipping the photo is not a failure) | Once per completion |
| `conversation_opened` | Chat screen gains focus with a resolved conversation | `useChatScreenAnalytics` | `conversation_type` | Per foreground visit |
| `conversation_creation_confirmed` | The group-create response confirms a new group | `useCreateGroup` | `conversation_type: group`, `member_count_bucket` | Per created group |
| `history_load_failed` | A history fetch fails | `useChatScreenAnalytics` | `load_kind` (`initial` / `older_page` / `refresh`), `error_code` | Once per failed fetch (`errorUpdateCount`) |

### Message and media

| Event | Trigger | App location | Properties | Repetition |
|---|---|---|---|---|
| `message_send_attempted` | A valid send enters the outbox. Blank sends never get there. | `useChatOutboxStore.addOutboxEntry` | `operation_id` (= `clientMessageId`), `message_type`, `conversation_type`, `is_reply`, `attachment_count`, `attempt_number` | Once per logical send |
| `message_send_confirmed` | The outbox entry first becomes `sent` | `useChatOutboxStore.updateOutboxStatus` | the above, plus `confirmed_via` (`api` / `socket` / `history`) and `duration_ms` (same process only) | Once per logical send |
| `message_send_failed` | The outbox entry goes from `pending` to `failed` | same | the above, plus `failure_stage` (`media_upload` / `message_submission`), `error_code`, `outcome`, `retryable` | Per failed attempt |
| `message_retry_started` | A manual Retry is accepted (`failed` → `pending`) | same | the above, with `attempt_number` incremented | Per retry |
| `message_recovery_completed` | Confirmation of an operation that had failed or was interrupted | same | the same as confirmed | Once per logical send |
| `attachment_selected` | A picker returns a valid selection. Cancelling does not count. | `ChatDetailScreen`, `AttachmentPickerMenu` | `message_type`, `source` (`camera` / `library` / `files`) | Per selection |
| `media_upload_started` | `uploadMedia` begins | `uploadService` | `upload_id` (= `clientUploadId`, reused across retries), `message_type`, `purpose`, `is_retry` | Per upload attempt |
| `media_upload_completed` | The backend reports the asset `ready` | `uploadService` | the above, plus `duration_ms` | Per ready asset |
| `media_upload_failed` | An upload cannot proceed. Cancellation and logout are excluded. | `uploadService` | the above, plus `failure_stage` (`read` / `authorization` / `transfer` / `completion`), `error_code`, `outcome`, `retryable` | Per failed attempt |

#### Why there is exactly one confirmation per send

Every confirmation path calls `useChatOutboxStore.updateOutboxStatus(id, "sent", { confirmedVia })`: the API response (`useSendMessage`), the socket echo (`useChatRealtime`) and the history reconcile after a restart (`useOutboxMessages`). The store never moves an entry out of `sent`, and it persists that status. So the event fires on the first transition into `sent` and never again: not on a second path, not on Retry, not after a restart. A late HTTP failure after a socket confirmation is ignored too.

A timeout produces `message_send_failed` with `outcome: unknown`. If the server did accept the message, a later socket or history confirmation produces `message_send_confirmed` plus a separate `message_recovery_completed`. The plan treats an interrupted send (app killed mid-send) as a failure that can be recovered.

### Additional features

| Event | Where | Properties |
|---|---|---|
| `message_action_completed` | `useMessageActions`, after the API confirms | `action` (`edit` / `delete` / `reaction_set` / `reaction_removed`) |
| `group_member_added` / `group_left` | `useGroupActions`, after the API confirms | `member_count_bucket` (members added) |
| `search_completed` | `useChatSearch`, 1 s after the query settles | `search_scope`, `result_count_bucket`, `query_length_bucket` (never the query) |
| `contact_discovery_completed` | `useContactDiscovery`, after matching | `matched_count_bucket`, `unmatched_count_bucket` (never contacts) |
| `permission_result` | Camera and photos (attachment menu), contacts, notifications | `permission_type`, `result` (`granted` / `limited` / `denied` / `blocked`) |
| `push_registration_completed` / `push_registration_failed` | `pushRegistration` | `platform`, `error_code` (never the token) |
| `conversation_setting_changed` | `useConversationActions`, after the API confirms | `setting` (`mute` / `archive` / `favourite` / `pin`), `enabled` |
| `security_setting_changed` | `useSecurityStore`, when the saved local state changes | `feature` (`pin` / `biometric`), `enabled` (never the PIN or biometric data) |

### Intentionally not tracked (yet)

| Event | Why |
|---|---|
| `signup_completed` | `POST /auth/otp/verify` does not say whether the account is new. Use `login_completed` (with `profile_complete: false` and `onboarding_started`) as the named first-login cohort. |
| `conversation_creation_confirmed` for direct chats | `POST /conversations/direct` returns 200 for both new and existing chats. Use `conversation_opened`. |
| `history_retry_started` | The chat screen has no deliberate history Retry control. Add the event with the control. |
| `message_delivery_observed` / `message_read_observed` | Optional. The socket exposes `receipt.delivered` / `receipt.read`, so these can be added in `useChatRealtime`, deduplicated per message, with `receipt_scope` for groups. |
| `attachment_opened` / `attachment_open_failed`, voice notes, `notification_opened`, `deep_link_opened` | The features have no viewer, recorder or notification-response handler yet. Add the events with the features. |

## Metrics (Firebase / BigQuery)

Count distinct `operation_id` / `upload_id`, not retry taps. Exclude `environment != production`.

- **Onboarding completion**: distinct users with `onboarding_completed` within 24 h of `onboarding_started`, divided by users with `onboarding_started`.
- **Activation**: users with a first `message_send_confirmed` within 24 h of their first `login_completed`, divided by that first-login cohort.
- **DAU / WAU**: distinct users with `conversation_opened` or `message_send_confirmed`.
- **Send confirmation rate**: distinct `operation_id` with `message_send_confirmed` within 24 h, divided by distinct `operation_id` with `message_send_attempted`. Report sends with no observed outcome separately as "unresolved".
- **Send confirmation time**: median and p95 of `duration_ms` on `message_send_confirmed`. Rows without `duration_ms` crossed a restart and are excluded.
- **Retry recovery rate**: distinct `operation_id` with `message_recovery_completed` divided by distinct `operation_id` with `message_retry_started`.
- **Media reliability**: per `upload_id`, completed vs failed (by `failure_stage`) vs unresolved, plus `duration_ms`.
- **Feature adoption**: distinct users with each feature event divided by active users.

Register the properties you break down by (`message_type`, `failure_stage`, `error_code`, `confirmed_via`, `environment`, …) as custom dimensions in the Firebase console, or query them in the BigQuery export.

## Tests

- `__tests__/unit/analytics/analytics.test.ts`: allowlist, value rules, never-throw, `app_opened` once, identity and ownership, error mapping.
- `__tests__/integration/chats/messageLifecycleAnalytics.test.ts`: one confirmation across API, socket and history; late failure ignored; timeout → Retry → confirm → recovery; restart reconcile; no A→B relabelling; no message text or filenames sent.
- `jest.setup.ts` mocks `@react-native-firebase/analytics` for all tests.
