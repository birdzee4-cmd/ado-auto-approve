# Project Planning LINE Daily Summary

## Implemented package set

- `OperationsHub-ProjectPlanningDeploymentNotificationv1.0.82-LINE-Paused-Import.zip` updates the existing deployment notification flow. Teams notifications and existing SharePoint tracking remain in place. LINE endpoint, auth header, payload, and sent/failed branches are retained under a `Condition_LINE_Enabled` gate. Its `lineNotificationEnabled` Boolean parameter defaults to `false`, so the event flow skips LINE after `Update_Teams_Sent` succeeds.
- `OperationsHub-ProjectPlanningLineDailySummaryv1.0.14-Import.zip` is the latest daily flow package. It runs at 23:00 in `SE Asia Standard Time`, reads the existing deployment history SharePoint list, selects 400→210 transitions whose `ChangedAt` is from Thailand midnight through the time the flow runs, deduplicates project names case-insensitively in first-transition order, sends the first transition's `ChangedAt` for each unique project, and calls the daily-summary API only when there are names. It includes the SharePoint API and connection resources and matching maps required by Power Automate package import. Earlier numbered ZIPs are immutable historical packages; import v1.0.14.
- The API endpoint `/api/project-planning-line-daily-summary` formats the heading as `Deployment Complete | yyyy-MM-dd` and each unique project as `• ProjectName | HH:mm` Thailand time, splitting at project boundaries into LINE-safe text messages. It authenticates using `X-Project-Planning-Token` with `PROJECT_PLANNING_NOTIFICATION_FLOW_TOKEN` and uses per-part LINE retry keys. For LINE 4xx validation errors, it returns the non-retryable status and a sanitized LINE `message`/`details` payload to Power Automate so invalid requests fail promptly. Transient LINE errors remain gateway failures and include safe provider details in the Azure function log.
- The HTTP action marks its inputs as secure so the flow token and project list are not exposed in run history; error outputs remain readable for diagnostics.

## Import and connection notes

1. Publish the repository's Static Web App API change so `/api/project-planning-line-daily-summary` is available. Keep the existing environment variables `PROJECT_PLANNING_NOTIFICATION_FLOW_TOKEN`, `PROJECT_PLANNING_LINE_CHANNEL_ACCESS_TOKEN`, and `PROJECT_PLANNING_LINE_TARGET_ID` configured.
2. Import the v1.0.82 deployment notification package and map SQL, SharePoint, and Teams connections to the same connections used by the current flow. Preserve the LINE endpoint/token/header values; confirm `lineNotificationEnabled` is `false` and the LINE action is under `Condition_LINE_Enabled`.
3. Import the separate daily summary v1.0.14 package as a new flow and select the existing SharePoint connection for `it-support@buzzebees.com`. Set the `X-Project-Planning-Token` placeholder to the exact raw value of `PROJECT_PLANNING_NOTIFICATION_FLOW_TOKEN` (no `Bearer` prefix). After confirming v1.0.14 is enabled, turn off the previous daily summary flow to avoid duplicate reports.
4. Confirm the recurrence says 23:00 Thailand time. Keep concurrency at 1.
5. Inspect the first run history. A day with no qualifying project names should finish without calling the API or sending a LINE message. If LINE rejects a request, read `lineMessage`/`lineDetails` from the HTTP action output and use the same tracking time to correlate the Azure function log. Do not repeatedly resubmit a 4xx validation failure; it will not succeed until the target or message issue is corrected.

## Data and behavior details

- Source list: `Project Planning Deployment Notifications Status History` (`520ebba2-0d9c-412c-a742-9b0c0359f4fd`) on `https://buzzebees.sharepoint.com/sites/ADOAuto-Approve`.
- It reads `PreviousStatus = 400`, `CurrentStatus = 210`, and `ChangedAt` since Thailand midnight, ordered ascending by `ChangedAt`.
- Names are deduplicated case-insensitively after trimming using a separate array of normalized name keys. The key array and display-name array are initialized in separate sequential actions before the loop, matching Power Automate's variable validation. The project array stores the first spelling/capitalization and `ChangedAt` for each name. The first detected transition determines position and the displayed time.
- `ChangedAt` is recorded when the ten-minute polling flow detects the SQL change. It can lag the underlying SQL transition by up to roughly one poll interval.
- LINE retry keys prevent duplicate acceptance for each message part within LINE's retry-key retention window. For a failed multi-part send, inspect the failed part and earlier delivery before a manual retry; a later retry can resend parts after the provider's retry-key window.
- No summary-ledger list is required because transition history already persists each qualifying state change. A blank list named `Project Planning LINE Daily Summary` was created on the ADO-Approve site during preparation but is not used by this implementation; it can remain unused or be removed by the site owner.

## Package-builder scripts

- `scripts/build-project-planning-notification-v1.0.80-line-daily.ps1` (builds v1.0.82)
- `scripts/build-project-planning-line-daily-summary-v1.0.0.ps1` (automatically increments the package patch version based on existing ZIPs; currently builds v1.0.14)

## Run failure investigation (2026-12-16)

- The 23:00 run read SharePoint in 0.7 seconds and completed filtering and event iteration in about 5.5 seconds. The HTTP action then retried eight times and failed after about 19 minutes.
- The HTTP action output was `502`, with API response `LINE request failed (HTTP 400)`, `sentParts=0`, and `totalParts=1`. The LINE provider's actual validation text was not previously surfaced; the API now returns whitelisted provider `message` and `details` fields without credentials or recipient identifiers.
- The v1.0.6 flow checked `UniqueProjectNames` (an array of objects) for a normalized string. That test never matched, causing duplicate project names. The newer flow uses `SeenProjectNameKeys` (normalized strings) for membership and appends the display name separately.
- The custom flow token was visible in HTTP action Run Inputs. Rotate `PROJECT_PLANNING_NOTIFICATION_FLOW_TOKEN` in Azure and update the imported Flow header to the same new raw value before the next run.
- Saving v1.0.9 in the Power Automate designer failed because the designer did not recognize the second variable initialized in the same action as available to the loop. v1.0.10 initializes `UniqueProjectNames` and `SeenProjectNameKeys` in separate sequential actions. A Dec 16 run later exposed that `Select_Project_Names` is a Compose action, so its value must be read with `outputs()` rather than `body()`. v1.0.13 corrects both the nonempty check and HTTP payload reference and verifies those expressions during packaging.