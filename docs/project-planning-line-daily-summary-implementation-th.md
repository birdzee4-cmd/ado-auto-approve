# Project Planning LINE Daily Summary

## Implemented package set

- `OperationsHub-ProjectPlanningDeploymentNotificationv1.0.82-LINE-Paused-Import.zip` updates the existing deployment notification flow. Teams notifications and existing SharePoint tracking remain in place. LINE endpoint, auth header, payload, and sent/failed branches are retained under a `Condition_LINE_Enabled` gate. Its `lineNotificationEnabled` Boolean parameter defaults to `false`, so the event flow skips LINE after `Update_Teams_Sent` succeeds.
- `OperationsHub-ProjectPlanningLineDailySummaryv1.0.6-Import.zip` is the latest separate daily flow package. It runs at 23:00 in `SE Asia Standard Time`, reads the existing deployment history SharePoint list, selects 400→210 transitions whose `ChangedAt` is from Thailand midnight through the time the flow runs, deduplicates project names in first-transition order, and calls the daily-summary API only when there are names. It includes the SharePoint API and connection resources and matching maps required by Power Automate package import. Earlier `v1.0.0`–`v1.0.5` ZIPs are immutable build iterations retained under the repository's package history rule; import only v1.0.6.
- The API endpoint `/api/project-planning-line-daily-summary` sends all names, splitting at project boundaries into LINE-safe text messages. It authenticates using `X-Project-Planning-Token` with the existing `PROJECT_PLANNING_NOTIFICATION_FLOW_TOKEN`, and uses per-part LINE retry keys.

## Import and connection notes

1. Publish the repository's Static Web App API change so `/api/project-planning-line-daily-summary` is available. Keep the existing environment variables `PROJECT_PLANNING_NOTIFICATION_FLOW_TOKEN`, `PROJECT_PLANNING_LINE_CHANNEL_ACCESS_TOKEN`, and `PROJECT_PLANNING_LINE_TARGET_ID` configured.
2. Import the v1.0.82 deployment notification package and map SQL, SharePoint, and Teams connections to the same connections used by the current flow. Preserve the LINE endpoint/token/header values; confirm `lineNotificationEnabled` is `false` and the LINE action is under `Condition_LINE_Enabled`.
3. Import the separate daily summary v1.0.6 package as a new flow and select the existing SharePoint connection for `it-support@buzzebees.com`. Set the `X-Project-Planning-Token` placeholder to the exact raw value of `PROJECT_PLANNING_NOTIFICATION_FLOW_TOKEN` (no `Bearer` prefix).
4. Confirm the recurrence says 23:00 Thailand time. Keep concurrency at 1.
5. Inspect the first run history. A day with no qualifying project names should finish without calling the API or sending a LINE message.

## Data and behavior details

- Source list: `Project Planning Deployment Notifications Status History` (`520ebba2-0d9c-412c-a742-9b0c0359f4fd`) on `https://buzzebees.sharepoint.com/sites/ADOAuto-Approve`.
- It reads `PreviousStatus = 400`, `CurrentStatus = 210`, and `ChangedAt` since Thailand midnight, ordered ascending by `ChangedAt`.
- Names are deduplicated case-insensitively after trimming. The first detected transition determines position; the first spelling/capitalization is retained.
- `ChangedAt` is recorded when the ten-minute polling flow detects the SQL change. It can lag the underlying SQL transition by up to roughly one poll interval.
- LINE retry keys prevent duplicate acceptance for each message part within LINE's retry-key retention window. For a failed multi-part send, inspect the failed part and earlier delivery before a manual retry; a later retry can resend parts after the provider's retry-key window.
- No summary-ledger list is required because transition history already persists each qualifying state change. A blank list named `Project Planning LINE Daily Summary` was created on the ADO-Approve site during preparation but is not used by this implementation; it can remain unused or be removed by the site owner.

## Package-builder scripts

- `scripts/build-project-planning-notification-v1.0.80-line-daily.ps1` (builds v1.0.82)
- `scripts/build-project-planning-line-daily-summary-v1.0.0.ps1` (automatically increments the package patch version based on existing ZIPs)


